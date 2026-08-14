import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export const ACCOUNT_OBJECTION_RESOLUTIONS = ["resolvida", "descartada"] as const;
export type AccountObjectionResolution = (typeof ACCOUNT_OBJECTION_RESOLUTIONS)[number];

export interface CreateAccountObjectionInput {
  companyId: string;
  opportunityId: string | null;
  sourceType: "reuniao" | "email" | "read_ai" | "manual";
  sourceMeetingId?: string | null;
  sourceCommunicationId?: string | null;
  text: string;
  aiRunId?: string | null;
  createdByUserId?: string | null;
}

const DETAIL_COLUMNS = [
  "id",
  "organization_id as organizationId",
  "company_id as companyId",
  "opportunity_id as opportunityId",
  "source_type as sourceType",
  "source_meeting_id as sourceMeetingId",
  "source_communication_id as sourceCommunicationId",
  "text",
  "status",
  "ai_run_id as aiRunId",
  "created_by_user_id as createdByUserId",
  "created_at as createdAt",
  "updated_at as updatedAt",
] as const;

/**
 * Dono de `account_objections` (doc 14 Fase 7, migration 0057) — objeção de conta como
 * entidade real (antes só existia dentro do JSON de `account_intelligence_snapshots`).
 *
 * ⚠ **Escopo mínimo desta fase.** Só o necessário para o executor de `sync_meeting_to_crm`/
 * `draft_communication_reply` (`ai-approval-decision.listener.ts`) gravar uma objeção real com
 * proveniência — `create()`/`list()`. `updateStatus()` (endpoint HTTP dedicado,
 * `AccountObjectionsController`) completa o CRUD mínimo desta fase: marcar
 * `resolvida`/`descartada`. Editar o TEXTO da objeção continua fora do escopo.
 */
@Injectable()
export class AccountObjectionsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async create(tenantContext: TenantContext, input: CreateAccountObjectionInput) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("account_objections")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: input.companyId,
          opportunity_id: input.opportunityId,
          source_type: input.sourceType,
          source_meeting_id: input.sourceMeetingId ?? null,
          source_communication_id: input.sourceCommunicationId ?? null,
          text: input.text,
          status: "aberta",
          ai_run_id: input.aiRunId ?? null,
          created_by_user_id: input.createdByUserId ?? null,
        })
        .returning(DETAIL_COLUMNS)
        .executeTakeFirstOrThrow();
      return inserted;
    });
  }

  async list(tenantContext: TenantContext, companyId: string) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("account_objections")
        .select(DETAIL_COLUMNS)
        .where("company_id", "=", companyId)
        .orderBy("created_at", "desc")
        .execute(),
    );
  }

  /**
   * Marca a objeção como `resolvida`/`descartada` — ação humana real (a tela de proveniência
   * exige um humano decidir, nunca a IA fecha uma objeção sozinha). Escopo por organização via
   * `withTenant` (RLS); 404 honesto quando a objeção não existe ou é de outro tenant, nunca
   * confirma existência cross-tenant.
   */
  async updateStatus(tenantContext: TenantContext, id: string, status: AccountObjectionResolution) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("account_objections")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("objeção não encontrada");
      await trx.updateTable("account_objections").set({ status }).where("id", "=", id).execute();
      return trx
        .selectFrom("account_objections")
        .select(DETAIL_COLUMNS)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }
}
