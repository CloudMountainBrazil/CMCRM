import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export interface ListAuditLogFilter {
  entityTable?: string;
  entityId?: string;
  action?: string;
  actorUserId?: string;
  page?: number;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 50;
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
          "actor.name as actorUserName",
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

      const [items, countRow] = await Promise.all([
        itemsBuilder
          .orderBy("audit_log.created_at", "desc")
          .limit(pageSize)
          .offset(offset)
          .execute(),
        countBuilder.executeTakeFirstOrThrow(),
      ]);

      return { items, page, pageSize, total: Number(countRow.count) };
    });
  }
}
