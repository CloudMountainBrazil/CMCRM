import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

type Trx = Transaction<Database>;

/** `notifications.kind` dos alertas do CMIaM aos administradores (texto livre na coluna). */
export const KIND_ALERTA_CMIAM = "cmiam_acesso_administrativo";

export interface AlertaCmiam {
  kind?: string;
  title: string;
  body: string;
  route?: string;
  sourceTable: string;
  sourceId: string;
}

/**
 * Alerta local aos administradores (doc 03 §6; doc 02 §13): uma linha em `notifications` — o sino
 * da interface — para cada administrador ATIVO da organização, na transação de quem chama. Texto e
 * `source_id` só trazem identificadores e códigos, nunca nome, e-mail nem corpo de resposta.
 */
export async function alertarAdministradores(
  trx: Trx,
  organizationId: string,
  alerta: AlertaCmiam,
): Promise<number> {
  const admins = await trx
    .selectFrom("users")
    .select("id")
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .execute();
  if (admins.length === 0) return 0;
  await trx
    .insertInto("notifications")
    .values(
      admins.map((admin) => ({
        organization_id: organizationId,
        user_id: admin.id,
        kind: alerta.kind ?? KIND_ALERTA_CMIAM,
        title: alerta.title,
        body: alerta.body,
        route: alerta.route ?? "/app/admin/users",
        source_table: alerta.sourceTable,
        source_id: alerta.sourceId,
      })),
    )
    .execute();
  return admins.length;
}

export type DetalheDeAuditoria = Record<string, string | number | boolean | null>;

export interface OpcoesDeAuditoria {
  /** Quem agiu, quando há pessoa (`audit_log.actor_user_id`). */
  userId?: string | null;
  entityTable?: string;
  /** Por padrão a própria organização: o evento não tem entidade (recusa antes de saber quem é). */
  entityId?: string;
  detalhes?: DetalheDeAuditoria;
  /** Evento que um desconhecido consegue provocar sem autenticar: no máximo 30 linhas por minuto. */
  limitar?: boolean;
  actorService?: string;
}

const JANELA_MS = 60_000;
const LINHAS_POR_JANELA = 30;

/**
 * F3 do CMIaM, C-1 — a trilha `auth.cmiam.*` e `contingency.*` em `audit_log` (doc 01 §10 e doc 02
 * §13: "gravados pelo produto na auditoria dele"), além do log estruturado.
 *
 * ## O que entra
 * `action` (`auth.cmiam.proof_rejected`...), o resultado e códigos curtos (`rule`, `code`). NUNCA
 * `code`, `state`, `nonce`, verificador PKCE, prova, senha, `h` ou corpo de resposta: quem chama
 * só tem como passar escalares, e este serviço não recebe objeto de requisição.
 *
 * ## Nunca derruba o fluxo
 * Falha ao gravar vai para o log com o NOME do erro e o fluxo segue: auditar não pode transformar
 * uma recusa em 500 nem abrir uma sessão. A recusa em si já é decidida antes.
 *
 * ## Inundação
 * Os eventos que um desconhecido provoca sem autenticar (`state_rejected`, `logout_rejected`...)
 * vêm com `limitar`: acima de 30 linhas por minuto por (organização, evento) o excedente é só
 * contado, e a contagem do que foi suprimido entra na primeira linha da janela seguinte.
 */
@Injectable()
export class CmiamAuditoria {
  private readonly logger = new Logger("CmiamAuditoria");
  private readonly janelas = new Map<
    string,
    { inicio: number; linhas: number; suprimidos: number }
  >();

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async registrar(
    organizationId: string,
    action: string,
    opcoes: OpcoesDeAuditoria = {},
    agora: number = Date.now(),
  ): Promise<void> {
    try {
      const suprimidos = opcoes.limitar ? this.passarPelaJanela(organizationId, action, agora) : 0;
      if (suprimidos === null) return;
      await withTenant(
        this.db,
        { organizationId, actorService: opcoes.actorService ?? "cmiam" },
        (trx) => this.inserir(trx, organizationId, action, opcoes, suprimidos),
      );
    } catch (erro) {
      this.logger.error(
        `não consegui auditar ${action} (org ${organizationId}): ${erro instanceof Error ? erro.name : "erro"}`,
      );
    }
  }

  /** Mesma gravação, na transação de quem chama (a auditoria some junto se ela voltar). */
  async registrarEm(
    trx: Trx,
    organizationId: string,
    action: string,
    opcoes: OpcoesDeAuditoria = {},
  ): Promise<void> {
    await this.inserir(trx, organizationId, action, opcoes, 0);
  }

  /** `null` = acima do limite da janela (a linha é suprimida); número = suprimidos da janela anterior. */
  private passarPelaJanela(org: string, action: string, agora: number): number | null {
    const chave = `${org}|${action}`;
    let j = this.janelas.get(chave);
    if (!j || agora - j.inicio >= JANELA_MS) {
      const anterior = j?.suprimidos ?? 0;
      j = { inicio: agora, linhas: 0, suprimidos: 0 };
      this.janelas.set(chave, j);
      if (this.janelas.size > 1_000) this.janelas.clear();
      j.linhas = 1;
      return anterior;
    }
    if (j.linhas >= LINHAS_POR_JANELA) {
      j.suprimidos += 1;
      return null;
    }
    j.linhas += 1;
    return 0;
  }

  private async inserir(
    trx: Trx,
    organizationId: string,
    action: string,
    o: OpcoesDeAuditoria,
    suprimidos: number,
  ): Promise<void> {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: organizationId,
        actor_user_id: o.userId ?? null,
        action,
        entity_table: o.entityTable ?? "organizations",
        entity_id: o.entityId ?? organizationId,
        changes: JSON.stringify({
          ...o.detalhes,
          ...(suprimidos > 0 ? { suprimidos_na_janela_anterior: suprimidos } : {}),
        }),
        actor_service: o.actorService ?? "cmiam",
      })
      .execute();
  }

  /** Alerta ao sino em transação própria; falha vai ao log e nunca sobe. */
  async alertar(organizationId: string, alerta: AlertaCmiam): Promise<void> {
    try {
      await withTenant(this.db, { organizationId }, (trx) =>
        alertarAdministradores(trx, organizationId, alerta),
      );
    } catch (erro) {
      this.logger.error(
        `não consegui alertar os administradores (org ${organizationId}): ${erro instanceof Error ? erro.name : "erro"}`,
      );
    }
  }
}
