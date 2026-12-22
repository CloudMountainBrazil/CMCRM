import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/** Quem agiu e em qual tenant. `TenantContext` de uma rota autenticada serve como está. */
export interface AtorDoEvento {
  organizationId: string;
  actorUserId?: string | null;
  requestId?: string;
  traceId?: string;
}

export type DetalheDoEvento = Record<string, string | number | boolean | null | undefined>;

export interface EventoDeAuditoria {
  /** Ex.: `auth.local.login`, `privacy.export`, `platform.credential.updated`. */
  action: string;
  entityTable: string;
  entityId: string;
  /** Só escalares. Chave com cara de segredo é descartada (ver `sanitizarDetalhes`). */
  detalhes?: DetalheDoEvento;
}

/**
 * Chave cujo NOME indica segredo ou corpo sensível: nunca vai para `audit_log`, mesmo que quem
 * chama passe por engano. É a defesa em profundidade da regra "nunca senha, token ou corpo sensível
 * no registro" — a regra primária é quem chama só passar identificadores e códigos.
 */
const CHAVE_SENSIVEL =
  /pass|senha|token|secret|segredo|cookie|authorization|api_?key|chave|hash|credential|credencial|cipher|body|corpo|payload/i;

const MAX_TEXTO = 200;

export function sanitizarDetalhes(detalhes: DetalheDoEvento | undefined): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  if (!detalhes) return saida;
  for (const [chave, valor] of Object.entries(detalhes)) {
    if (valor === undefined) continue;
    if (CHAVE_SENSIVEL.test(chave)) continue;
    if (typeof valor === "string") saida[chave] = valor.slice(0, MAX_TEXTO);
    else if (typeof valor === "number" || typeof valor === "boolean" || valor === null) {
      saida[chave] = valor;
    }
  }
  return saida;
}

/**
 * Grava o evento na transação de quem chama (que já está no `withTenant`): o registro e a mudança
 * entram juntos ou nenhum dos dois entra.
 */
export async function inserirEvento(
  trx: Transaction<Database>,
  ator: AtorDoEvento,
  evento: EventoDeAuditoria,
): Promise<void> {
  await trx
    .insertInto("audit_log")
    .values({
      organization_id: ator.organizationId,
      actor_user_id: ator.actorUserId ?? null,
      action: evento.action,
      entity_table: evento.entityTable,
      entity_id: evento.entityId,
      changes: JSON.stringify({ evento: sanitizarDetalhes(evento.detalhes) }),
      request_id: ator.requestId ?? null,
      trace_id: ator.traceId ?? null,
    })
    .execute();
}

/**
 * AUD5 — gravação EXPLÍCITA em `audit_log` para o que o trigger de banco não enxerga: ação sem
 * mudança de linha auditada (leitura/exportação, login, refresh, logout, teste de conexão) ou em
 * tabela sem `organization_id` (`platform_*`, que o RLS do ledger não aceitaria).
 *
 * `changes` = `{ evento: {...escalares} }`. Nunca recebe objeto de requisição, senha, token nem
 * corpo: só escalares, e `sanitizarDetalhes` derruba chave de nome sensível.
 *
 * `obrigatorio: true` (exportação do tenant, credencial, atualização da plataforma): a falha de
 * gravação PROPAGA e a operação não acontece — agir sem rastro é o que esta entrega fecha.
 * `obrigatorio: false` (login/refresh/logout): a falha vai ao log com o NOME do erro e o fluxo
 * segue, porque auditar não pode derrubar a entrada de ninguém no sistema.
 */
@Injectable()
export class AuditEventService {
  private readonly logger = new Logger("AuditEventService");

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async registrar(
    ator: AtorDoEvento,
    evento: EventoDeAuditoria,
    opcoes: { obrigatorio?: boolean } = {},
  ): Promise<void> {
    try {
      await withTenant(
        this.db,
        {
          organizationId: ator.organizationId,
          actorUserId: ator.actorUserId ?? undefined,
          requestId: ator.requestId,
          traceId: ator.traceId,
        },
        (trx) => inserirEvento(trx, ator, evento),
      );
    } catch (erro) {
      if (opcoes.obrigatorio) throw erro;
      this.logger.error(
        `não consegui auditar ${evento.action} (org ${ator.organizationId}): ${erro instanceof Error ? erro.name : "erro"}`,
      );
    }
  }
}
