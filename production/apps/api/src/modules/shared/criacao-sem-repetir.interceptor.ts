import { createHash, randomUUID } from "node:crypto";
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
import { antesDoCommit, withTenant, type Database, type TenantContext } from "db";
import type { FastifyRequest } from "fastify";
import { sql, type Kysely, type Transaction } from "kysely";
import { catchError, from, mergeMap, Observable } from "rxjs";
import { KYSELY_DB } from "../../db/db.module.js";

export const CABECALHO_DA_CHAVE = "idempotency-key";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESPERA_MS = 10_000;
const MEMORIA_MS = 10 * 60_000;
/** LOTE25: o processo vivo dá sinal a cada 5 s; sem sinal por 30 s, o pedido pode ser retomado. */
const SINAL_MS = 5_000;
export const SEM_SINAL_MS = 30_000;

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

type Criado = { t: string; id: string };

/** O registro que a rota cria, achado entre o que a transação inseriu. */
export function oQueFoiCriado(rota: string, criados: readonly Criado[]): { id: string } | null {
  const partes = rota.split("?")[0]!.split("/");
  const ultima = partes.filter((p) => p && !UUID.test(p)).at(-1) ?? "";
  const alvo = ultima === "convert" ? "opportunities" : ultima.replaceAll("-", "_");
  const tabelas = new Set(criados.map((c) => c.t));
  const achado =
    criados.find((c) => c.t === alvo) ??
    criados.find((c) => c.t.endsWith(`_${alvo}`)) ??
    (tabelas.size === 1 ? criados[0] : undefined);
  return achado ? { id: achado.id } : null;
}

type Pedido = { chave: string; rota: string; corpoHash: string; userId: string; dono: string };

/**
 * CMCRM-LOTE24: ponto único contra a criação repetida. A tela manda `Idempotency-Key`, uma por
 * abertura de formulário; o segundo pedido igual recebe o resultado do primeiro. Dois registros
 * iguais feitos de propósito vêm de formulários abertos em momentos diferentes, com chaves
 * diferentes, e os dois são gravados. Pedido sem o cabeçalho, ou sem usuário (portas de máquina,
 * que têm o controle próprio), passa direto.
 *
 * LOTE25: a transação que cria o registro marca a chave no mesmo commit. Marcada, a chave nunca
 * mais é solta: erro ou queda depois disso devolve o que foi criado. Sem marca e sem sinal do
 * processo, a repetição assume o pedido; o processo antigo, se voltar, não consegue mais gravar.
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
      dono: randomUUID(),
    };
    return from(this.reservarOuEsperar(tenant, pedido)).pipe(
      mergeMap((antes) => {
        if (antes) return [antes.corpo];
        return this.executar(tenant, pedido, next).pipe(
          mergeMap(async (corpo: unknown) => {
            await this.concluir(tenant, pedido, corpo);
            return corpo;
          }),
          catchError((erro: unknown) =>
            from(this.falhou(tenant, pedido)).pipe(
              mergeMap(() => {
                throw erro;
              }),
            ),
          ),
        );
      }),
    );
  }

  /** Roda a criação dando sinal de vida e marcando a chave em cada transação que inserir. */
  private executar(tenant: TenantContext, p: Pedido, next: CallHandler): Observable<unknown> {
    return new Observable((assinante) => {
      let aberto = true;
      const sinal = setInterval(() => {
        void withTenant(this.db, tenant, (trx) =>
          sql`update chaves_de_criacao set visto_em = now()
               where ${this.onde(tenant, p)} and dono = ${p.dono}`.execute(trx),
        ).catch((erro: Error) => this.log.warn(`sinal da chave falhou: ${erro.name}`));
      }, SINAL_MS);
      const parar = () => {
        aberto = false;
        clearInterval(sinal);
      };
      const assinatura = antesDoCommit.run(
        async (trx) => {
          if (aberto) await this.marcar(trx, tenant, p);
        },
        () => next.handle().subscribe(assinante),
      );
      assinatura.add(parar);
      return assinatura;
    });
  }

  /** Dentro da transação da criação: sem linha inserida, nada a marcar. */
  private async marcar(trx: Transaction<Database>, tenant: TenantContext, p: Pedido) {
    const { rows } = await sql<Criado>`
      select entity_table as t, entity_id as id from audit_log
       where organization_id = ${tenant.organizationId} and created_at = now()
         and action = 'insert'
         and entity_table <> 'chaves_de_criacao'
       limit 50`.execute(trx);
    if (!rows.length) return;
    const marcada = await sql`update chaves_de_criacao
         set gravada_em = now(),
             criados = coalesce(criados, '[]'::jsonb) || ${JSON.stringify(rows)}::jsonb
       where ${this.onde(tenant, p)} and dono = ${p.dono}
       returning chave`.execute(trx);
    // Outro processo assumiu este pedido: desfaz esta transação em vez de criar em dobro.
    if (!marcada.rows.length) {
      throw new ConflictException("Este registro já está sendo gravado. Confira a lista.");
    }
  }

  private onde(tenant: TenantContext, p: Pedido) {
    return sql`organization_id = ${tenant.organizationId} and user_id = ${p.userId}
      and chave = ${p.chave} and rota = ${p.rota} and corpo_hash = ${p.corpoHash}`;
  }

  private id(tenant: TenantContext, p: Pedido): string {
    return [tenant.organizationId, p.userId, p.chave, p.rota, p.corpoHash].join("|");
  }

  /** `null`: este pedido deve gravar (é o primeiro, ou o anterior morreu sem gravar nada). */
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
          insert into chaves_de_criacao (organization_id, user_id, chave, rota, corpo_hash, dono)
          values (${tenant.organizationId}, ${p.userId}, ${p.chave}, ${p.rota}, ${p.corpoHash},
            ${p.dono})
          on conflict do nothing returning chave`.execute(trx);
        if (novo.rows.length) return "primeiro" as const;
        const assumido = await sql`update chaves_de_criacao
             set dono = ${p.dono}, visto_em = now()
           where ${this.onde(tenant, p)} and dono is not null and gravada_em is null
             and concluida_em is null
             and visto_em < now() - make_interval(secs => ${SEM_SINAL_MS / 1000})
           returning chave`.execute(trx);
        if (assumido.rows.length) return "primeiro" as const;
        const { rows } = await sql<{
          resposta: unknown;
          semResposta: boolean;
          concluida: boolean;
          criados: Criado[] | null;
        }>`select resposta, resposta is null as "semResposta",
                  concluida_em is not null as concluida, criados
             from chaves_de_criacao where ${this.onde(tenant, p)}`.execute(trx);
        return rows[0];
      });
      if (achado === "primeiro") return null;
      if (achado?.concluida) {
        const guardado = this.memoria.get(this.id(tenant, p));
        if (guardado) return { corpo: guardado.corpo };
        // Fechada sem resposta guardada: o erro veio depois de gravar.
        return {
          corpo: achado.semResposta
            ? this.recuperado(p, achado.criados)
            : (achado.resposta ?? undefined),
        };
      }
      if (Date.now() > limite) {
        // Gravou e o processo caiu antes de responder: devolve o que foi criado.
        if (achado?.criados) return { corpo: this.recuperado(p, achado.criados) };
        throw new ConflictException(
          "Este registro ainda está sendo gravado. Confira a lista antes de tentar de novo.",
        );
      }
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }

  private recuperado(p: Pedido, criados: Criado[] | null): unknown {
    if (!criados) return undefined;
    const achado = oQueFoiCriado(p.rota, criados);
    if (achado) return achado;
    throw new ConflictException(
      "Este registro pode já ter sido gravado. Confira a lista antes de criar outro.",
    );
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
           where ${this.onde(tenant, p)} and dono = ${p.dono}`.execute(trx),
    ).catch((erro: Error) => this.log.error(`chave não concluída: ${erro.name}`));
  }

  /** Nada gravado: solta a chave. Já gravado: fecha, e a repetição recebe o que foi criado. */
  private async falhou(tenant: TenantContext, p: Pedido): Promise<void> {
    await withTenant(this.db, tenant, async (trx) => {
      await sql`delete from chaves_de_criacao
           where ${this.onde(tenant, p)} and dono = ${p.dono} and gravada_em is null`.execute(trx);
      await sql`update chaves_de_criacao set concluida_em = now()
           where ${this.onde(tenant, p)} and dono = ${p.dono} and gravada_em is not null`.execute(
        trx,
      );
    }).catch((erro: Error) => this.log.error(`chave não liberada: ${erro.name}`));
  }
}
