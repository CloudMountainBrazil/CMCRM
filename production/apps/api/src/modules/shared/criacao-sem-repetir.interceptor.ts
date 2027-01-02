import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { withTenant, type Database, type TenantContext } from "db";
import type { FastifyRequest } from "fastify";
import { sql, type Kysely } from "kysely";
import { catchError, from, mergeMap, type Observable } from "rxjs";
import { KYSELY_DB } from "../../db/db.module.js";

export const CABECALHO_DA_CHAVE = "idempotency-key";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESPERA_MS = 10_000;
const MEMORIA_MS = 10 * 60_000;

/** O que fica gravado da resposta: identificadores, números e booleanos. Nunca texto de pessoa. */
export function soReferencias(v: unknown): unknown {
  if (typeof v === "string") return UUID.test(v) ? v : undefined;
  if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
  if (Array.isArray(v)) return v.map(soReferencias).filter((x) => x !== undefined);
  if (typeof v !== "object" || v instanceof Date) return undefined;
  return Object.fromEntries(
    Object.entries(v)
      .map(([k, x]) => [k, soReferencias(x)] as const)
      .filter(([, x]) => x !== undefined),
  );
}

type Pedido = { chave: string; rota: string; corpoHash: string; userId: string };

/**
 * CMCRM-LOTE24: ponto único contra a criação repetida. A tela manda `Idempotency-Key`, uma por
 * abertura de formulário; o segundo pedido igual recebe o resultado do primeiro. Dois registros
 * iguais feitos de propósito vêm de formulários abertos em momentos diferentes, com chaves
 * diferentes, e os dois são gravados. Pedido sem o cabeçalho, ou sem usuário (portas de máquina,
 * que têm o controle próprio), passa direto.
 */
@Injectable()
export class CriacaoSemRepetirInterceptor implements NestInterceptor {
  private readonly log = new Logger("CriacaoSemRepetir");
  /** Resposta inteira por poucos minutos, só neste processo; o banco guarda as referências. */
  private readonly memoria = new Map<string, { corpo: unknown; ate: number }>();

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { tenantContext?: TenantContext }>();
    const chave = request.headers[CABECALHO_DA_CHAVE];
    const tenant = request.tenantContext;
    if (request.method !== "POST" || chave === undefined || !tenant?.actorUserId) {
      return next.handle();
    }
    if (typeof chave !== "string" || !UUID.test(chave)) {
      throw new BadRequestException("chave de repetição inválida");
    }
    const pedido: Pedido = {
      chave: chave.toLowerCase(),
      rota: request.url,
      corpoHash: createHash("sha256")
        .update(JSON.stringify(request.body ?? null))
        .digest("hex"),
      userId: tenant.actorUserId,
    };
    return from(this.reservarOuEsperar(tenant, pedido)).pipe(
      mergeMap((antes) => {
        if (antes) return [antes.corpo];
        return next.handle().pipe(
          mergeMap(async (corpo: unknown) => {
            await this.concluir(tenant, pedido, corpo);
            return corpo;
          }),
          // Falhou: nada foi gravado, e a pessoa pode tentar de novo com o mesmo formulário.
          catchError((erro: unknown) =>
            from(this.liberar(tenant, pedido)).pipe(
              mergeMap(() => {
                throw erro;
              }),
            ),
          ),
        );
      }),
    );
  }

  private id(tenant: TenantContext, p: Pedido): string {
    return [tenant.organizationId, p.userId, p.chave, p.rota, p.corpoHash].join("|");
  }

  /** `null`: este pedido é o primeiro e deve gravar. */
  private async reservarOuEsperar(
    tenant: TenantContext,
    p: Pedido,
  ): Promise<{ corpo: unknown } | null> {
    const limite = Date.now() + ESPERA_MS;
    for (;;) {
      const achado = await withTenant(this.db, tenant, async (trx) => {
        await sql`delete from chaves_de_criacao
           where organization_id = ${tenant.organizationId} and user_id = ${p.userId}
             and created_at < now() - interval '1 day'`.execute(trx);
        const novo = await sql`
          insert into chaves_de_criacao (organization_id, user_id, chave, rota, corpo_hash)
          values (${tenant.organizationId}, ${p.userId}, ${p.chave}, ${p.rota}, ${p.corpoHash})
          on conflict do nothing returning chave`.execute(trx);
        if (novo.rows.length) return "primeiro" as const;
        const { rows } = await sql<{ resposta: unknown; concluida: boolean }>`
          select resposta, concluida_em is not null as concluida from chaves_de_criacao
           where organization_id = ${tenant.organizationId} and user_id = ${p.userId}
             and chave = ${p.chave} and rota = ${p.rota} and corpo_hash = ${p.corpoHash}`.execute(
          trx,
        );
        return rows[0];
      });
      if (achado === "primeiro") return null;
      if (achado?.concluida) {
        const guardado = this.memoria.get(this.id(tenant, p));
        return { corpo: guardado ? guardado.corpo : (achado.resposta ?? undefined) };
      }
      if (Date.now() > limite) {
        throw new ConflictException(
          "Este registro ainda está sendo gravado. Confira a lista antes de tentar de novo.",
        );
      }
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }

  private async concluir(tenant: TenantContext, p: Pedido, corpo: unknown): Promise<void> {
    const agora = Date.now();
    for (const [k, v] of this.memoria) {
      if (v.ate > agora && this.memoria.size < 1000) break;
      this.memoria.delete(k);
    }
    this.memoria.set(this.id(tenant, p), { corpo, ate: agora + MEMORIA_MS });
    const referencias = JSON.stringify(soReferencias(corpo) ?? null);
    // O registro já foi gravado: falhar aqui não pode virar erro para a pessoa.
    await withTenant(this.db, tenant, (trx) =>
      sql`update chaves_de_criacao set resposta = ${referencias}::jsonb, concluida_em = now()
           where organization_id = ${tenant.organizationId} and user_id = ${p.userId}
             and chave = ${p.chave} and rota = ${p.rota} and corpo_hash = ${p.corpoHash}`.execute(
        trx,
      ),
    ).catch((erro: Error) => this.log.error(`chave não concluída: ${erro.name}`));
  }

  private async liberar(tenant: TenantContext, p: Pedido): Promise<void> {
    await withTenant(this.db, tenant, (trx) =>
      sql`delete from chaves_de_criacao
           where organization_id = ${tenant.organizationId} and user_id = ${p.userId}
             and chave = ${p.chave} and rota = ${p.rota} and corpo_hash = ${p.corpoHash}`.execute(
        trx,
      ),
    ).catch((erro: Error) => this.log.error(`chave não liberada: ${erro.name}`));
  }
}
