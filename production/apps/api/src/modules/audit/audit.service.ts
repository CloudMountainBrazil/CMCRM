import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export interface ListAuditLogFilter {
  entityTable?: string;
  entityId?: string;
  action?: string;
  actorUserId?: string;
  /** Só o que pessoas fizeram, ou só o que o sistema fez. */
  autor?: "pessoas" | "sistema";
  page?: number;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Onde cada identificador citado na trilha tem nome. Só leitura; a linha gravada não muda. */
const FONTES_DE_NOME = [
  ["users", "name"],
  ["companies", "name"],
  ["people", "name"],
  ["leads", "contact_name"],
  ["opportunities", "name"],
  ["pipelines", "name"],
  ["stages", "name"],
  ["teams", "name"],
] as const;

async function nomesDosIdentificadores(
  trx: Transaction<Database>,
  items: { entityId: string; changes: unknown }[],
): Promise<Record<string, string>> {
  const ids = new Set<string>();
  const colher = (valor: unknown) => {
    if (typeof valor === "string" && UUID.test(valor)) ids.add(valor);
  };
  for (const item of items) {
    colher(item.entityId);
    const changes = (item.changes ?? {}) as { old?: object | null; new?: object | null };
    for (const lado of [changes.old, changes.new]) Object.values(lado ?? {}).forEach(colher);
  }
  const nomes: Record<string, string> = {};
  if (ids.size === 0) return nomes;
  for (const [tabela, coluna] of FONTES_DE_NOME) {
    const linhas = await sql<{ id: string; nome: string | null }>`
      select id, ${sql.ref(coluna)} as nome from ${sql.table(tabela)}
      where id in (${sql.join([...ids])})
    `.execute(trx);
    for (const linha of linhas.rows) if (linha.nome) nomes[linha.id] = linha.nome;
  }
  return nomes;
}
const MAX_PAGE_SIZE = 200;

/**
 * Dona de `audit_log` (doc 10 §3 Fase 11) — leitura apenas: a tabela é escrita
 * exclusivamente pelo trigger de banco `audit_log_capture()`/`audit_log_capture_company_
 * people()` (migration 0013), nunca por um `INSERT` de aplicação (nem este serviço tem
 * método de escrita). LEFT JOIN em `users` só para exibir o nome do ator — leitura de
 * metadado de identidade, não uma validação de posse de FK cross-módulo (doc 10 §2 item 3),
 * então não fere a disciplina de "módulo dono" do resto do sistema.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list(tenantContext: TenantContext, filter: ListAuditLogFilter) {
    const page = filter.page && filter.page > 0 ? Math.floor(filter.page) : 1;
    const pageSize =
      filter.pageSize && filter.pageSize > 0
        ? Math.min(Math.floor(filter.pageSize), MAX_PAGE_SIZE)
        : DEFAULT_PAGE_SIZE;
    const offset = (page - 1) * pageSize;

    return withTenant(this.db, tenantContext, async (trx) => {
      let itemsBuilder = trx
        .selectFrom("audit_log")
        .leftJoin("users as actor", "actor.id", "audit_log.actor_user_id")
        .select([
          "audit_log.id",
          "audit_log.actor_user_id as actorUserId",
          // autor pseudonimizado pela eliminação não tem linha em `users`: não é "o sistema"
          sql<string | null>`case when audit_log.actor_user_id is null then null
            else coalesce(actor.name, 'Usuário removido') end`.as("actorUserName"),
          "audit_log.action",
          "audit_log.entity_table as entityTable",
          "audit_log.entity_id as entityId",
          "audit_log.changes",
          "audit_log.created_at as createdAt",
        ]);
      let countBuilder = trx
        .selectFrom("audit_log")
        .select((eb) => eb.fn.countAll<string>().as("count"));

      if (filter.entityTable) {
        itemsBuilder = itemsBuilder.where("audit_log.entity_table", "=", filter.entityTable);
        countBuilder = countBuilder.where("audit_log.entity_table", "=", filter.entityTable);
      }
      // doc 12 Fase 4: aba "Histórico" da Empresa 360 nunca foi religada — reusa a mesma
      // trilha imutável já provada na Fase 11 do Gate F, filtrada por entidade.
      if (filter.entityId) {
        itemsBuilder = itemsBuilder.where("audit_log.entity_id", "=", filter.entityId);
        countBuilder = countBuilder.where("audit_log.entity_id", "=", filter.entityId);
      }
      if (filter.action) {
        itemsBuilder = itemsBuilder.where("audit_log.action", "=", filter.action);
        countBuilder = countBuilder.where("audit_log.action", "=", filter.action);
      }
      if (filter.actorUserId) {
        itemsBuilder = itemsBuilder.where("audit_log.actor_user_id", "=", filter.actorUserId);
        countBuilder = countBuilder.where("audit_log.actor_user_id", "=", filter.actorUserId);
      }

      if (filter.autor) {
        const op = filter.autor === "pessoas" ? "is not" : "is";
        itemsBuilder = itemsBuilder.where("audit_log.actor_user_id", op, null);
        countBuilder = countBuilder.where("audit_log.actor_user_id", op, null);
      }

      const [items, countRow] = await Promise.all([
        itemsBuilder
          .orderBy("audit_log.created_at", "desc")
          .limit(pageSize)
          .offset(offset)
          .execute(),
        countBuilder.executeTakeFirstOrThrow(),
      ]);

      const names = await nomesDosIdentificadores(trx, items);
      return { items, page, pageSize, total: Number(countRow.count), names };
    });
  }

  /**
   * CRM-CADEIA — confere a cadeia de hashes da organização (migration 0158, `audit_chain_verify()`):
   * sequência sem lacuna, cada registro apontando para o hash do anterior, conteúdo igual ao hash
   * gravado e cabeça da cadeia igual ao último registro. Lápides (eliminação por retenção/titular) e
   * linhas anonimizadas são contadas e atravessadas. `headHash` é a âncora: guarde-a fora do banco.
   */
  async verifyChain(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const r = await sql<{
        ok: boolean;
        checked: string;
        head_seq: string;
        head_hash: string;
        first_broken_seq: string | null;
        reason: string | null;
        tombstones: string;
        amended: string;
        legacy_rows: string;
        chain_started_at: Date | null;
      }>`select * from audit_chain_verify()`.execute(trx);
      const row = r.rows[0]!;
      return {
        ok: row.ok,
        checked: Number(row.checked),
        headSeq: Number(row.head_seq),
        headHash: row.head_hash,
        firstBrokenSeq: row.first_broken_seq === null ? null : Number(row.first_broken_seq),
        reason: row.reason,
        removedByRetention: Number(row.tombstones),
        anonymized: Number(row.amended),
        beforeChain: Number(row.legacy_rows),
        chainStartedAt: row.chain_started_at,
      };
    });
  }
}
