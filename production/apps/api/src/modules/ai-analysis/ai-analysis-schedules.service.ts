import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiAgentsService } from "../ai-agents/ai-agents.service.js";
import { isOwnRowsProfile, resolveOwnRowsViewer } from "../permissions/row-scope.js";

export type ScheduleCadence = "diaria" | "semanal" | "mensal";

export interface AnalysisScheduleDto {
  id: string;
  name: string;
  prompt: string;
  cadence: ScheduleCadence;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastAiRunId: string | null;
  createdByName: string | null;
}

const CADENCES: ScheduleCadence[] = ["diaria", "semanal", "mensal"];

/**
 * Teto de agendamentos ativos por organização — **achado MÉDIO da revisão desta fase (M2)**: a
 * primeira versão não tinha limite nenhum, e a revisão criou 12 agendamentos diários numa
 * organização de teste sem esbarrar em nada. Cada um é uma execução paga por ciclo; um teto é
 * o que impede um usuário de comprometer o orçamento mensal inteiro da organização com alguns
 * cliques. 20 é folgado para uso real e ainda assim limita o estrago.
 */
const MAX_SCHEDULES_PER_ORG = 20;

/**
 * Agendamento de análises (doc 14 §2 Fase 6, escopo 3 — "reaproveitar e agendar, com guarda de
 * orçamento").
 *
 * ⚠ **A guarda de orçamento não é nova nem paralela**: quem barra a execução é o mesmo controle
 * já real em `runAiAgentActivity` (`ai_enabled`, `ai_monthly_budget_usd` vs.
 * `ai_current_month_usage_usd`), verificado ANTES de qualquer chamada de modelo. O que esta
 * fase acrescenta é **tornar o resultado visível**: a varredura grava `last_run_status =
 * 'pulado_orcamento'` e a tela mostra isso — um agendamento que parou de rodar por teto
 * estourado tem de dizer que parou, em vez de simplesmente sumir.
 */
@Injectable()
export class AiAnalysisSchedulesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAgentsService) private readonly aiAgents: AiAgentsService,
  ) {}

  async list(tenantContext: TenantContext, viewerEmail: string): Promise<AnalysisScheduleDto[]> {
    const rows = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
      if (!viewer) return [];
      return trx
        .selectFrom("ai_analysis_schedules")
        .leftJoin("users as creator", "creator.id", "ai_analysis_schedules.created_by_user_id")
        .select([
          "ai_analysis_schedules.id",
          "ai_analysis_schedules.name",
          "ai_analysis_schedules.prompt",
          "ai_analysis_schedules.cadence",
          "ai_analysis_schedules.enabled",
          "ai_analysis_schedules.next_run_at as nextRunAt",
          "ai_analysis_schedules.last_run_at as lastRunAt",
          "ai_analysis_schedules.last_run_status as lastRunStatus",
          "ai_analysis_schedules.last_ai_run_id as lastAiRunId",
          "creator.name as createdByName",
        ])
        .orderBy("ai_analysis_schedules.created_at", "desc")
        .$if(isOwnRowsProfile(viewer), (qb) =>
          qb.where("ai_analysis_schedules.created_by_user_id", "=", viewer.userId),
        )
        .execute();
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      prompt: row.prompt,
      cadence: row.cadence as ScheduleCadence,
      enabled: row.enabled,
      nextRunAt: new Date(row.nextRunAt).toISOString(),
      lastRunAt: row.lastRunAt ? new Date(row.lastRunAt).toISOString() : null,
      lastRunStatus: row.lastRunStatus,
      lastAiRunId: row.lastAiRunId,
      createdByName: row.createdByName,
    }));
  }

  async create(
    tenantContext: TenantContext,
    viewerEmail: string,
    input: { name: string; prompt: string; cadence: string },
  ) {
    if (!CADENCES.includes(input.cadence as ScheduleCadence)) {
      throw new BadRequestException(`cadência inválida: ${input.cadence}`);
    }
    await this.aiAgents.assertCanRequest(tenantContext, viewerEmail, "analise-ia");
    return withTenant(this.db, tenantContext, async (trx) => {
      const total = await trx
        .selectFrom("ai_analysis_schedules")
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .executeTakeFirst();
      if (Number(total?.total ?? 0) >= MAX_SCHEDULES_PER_ORG) {
        throw new BadRequestException(
          `esta organização já tem ${MAX_SCHEDULES_PER_ORG} análises agendadas — remova alguma antes de criar outra (controle real de custo de IA)`,
        );
      }
      const user = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      const inserted = await trx
        .insertInto("ai_analysis_schedules")
        .values({
          organization_id: tenantContext.organizationId,
          created_by_user_id: user?.id ?? null,
          name: input.name.trim().slice(0, 120),
          prompt: input.prompt.trim(),
          cadence: input.cadence,
          enabled: true,
          next_run_at: nextRunAt(input.cadence as ScheduleCadence, new Date()).toISOString(),
        })
        .returning(["id", "name", "cadence", "next_run_at as nextRunAt"])
        .executeTakeFirstOrThrow();
      return inserted;
    });
  }

  /**
   * **Achado MÉDIO (M2)**: ligar/desligar e remover não checavam autoria — qualquer usuário com
   * `business.write` desativava ou apagava o agendamento de outro. Dono ou `org_admin`.
   */
  async setEnabled(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    enabled: boolean,
  ) {
    if (enabled) {
      await withTenant(this.db, tenantContext, (trx) =>
        this.assertOwnSchedule(trx, viewerEmail, id),
      );
      // Religar é pedir de novo.
      await this.aiAgents.assertCanRequest(tenantContext, viewerEmail, "analise-ia");
    }
    await withTenant(this.db, tenantContext, async (trx) => {
      await this.assertOwnSchedule(trx, viewerEmail, id);
      await trx
        .updateTable("ai_analysis_schedules")
        .set({ enabled })
        .where("id", "=", id)
        .execute();
    });
    return { id, enabled };
  }

  async remove(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await withTenant(this.db, tenantContext, async (trx) => {
      await this.assertOwnSchedule(trx, viewerEmail, id);
      await trx.deleteFrom("ai_analysis_schedules").where("id", "=", id).execute();
    });
    return { deleted: true };
  }

  private async assertOwnSchedule(
    trx: Transaction<Database>,
    viewerEmail: string,
    id: string,
  ): Promise<void> {
    const schedule = await trx
      .selectFrom("ai_analysis_schedules")
      .select(["id", "created_by_user_id as createdByUserId"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!schedule) throw new NotFoundException("agendamento não encontrado");
    const viewer = await trx
      .selectFrom("users")
      .select(["id", "role"])
      .where("email", "=", viewerEmail)
      .executeTakeFirst();
    const isOwner =
      schedule.createdByUserId !== null && schedule.createdByUserId === (viewer?.id ?? null);
    if (!isOwner && viewer?.role !== "org_admin") {
      throw new NotFoundException("agendamento não encontrado");
    }
  }
}

/**
 * Próximo disparo. Sempre no futuro e sempre no mesmo horário do dia (09:00 UTC) — um
 * agendamento que dispara "24h depois do clique" acabaria migrando para a madrugada.
 */
export function nextRunAt(cadence: ScheduleCadence, from: Date): Date {
  const base = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 9));
  if (base <= from) base.setUTCDate(base.getUTCDate() + 1);
  if (cadence === "diaria") return base;
  if (cadence === "semanal") {
    base.setUTCDate(base.getUTCDate() + 6);
    return base;
  }
  base.setUTCMonth(base.getUTCMonth() + 1);
  return base;
}
