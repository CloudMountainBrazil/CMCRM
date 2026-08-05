import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * Dono de `pipelines`/`stages` (doc 10 §2 item 3). Fase 3: só leitura exposta ao frontend
 * (`GET /pipelines`) — o Kanban precisa das etapas reais para renderizar colunas e aplicar
 * `requires_next_action`/`requires_expected_close_date` (item 43 do doc08). CRUD de etapas
 * (hoje mock em `AdminPipelinesPage.tsx`) fica fora do escopo desta fase — nenhuma tela nova
 * religada além do Kanban/Oportunidade 360 (doc 10 §3), mesma disciplina de "cada fase só
 * religa o que é dona" já usada nas Fases 1-2.
 */
@Injectable()
export class PipelinesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const pipelines = await trx
        .selectFrom("pipelines")
        .select(["id", "name", "is_default as isDefault", "created_at as createdAt"])
        .orderBy("created_at", "asc")
        .execute();
      const stages = await trx
        .selectFrom("stages")
        .select([
          "id",
          "pipeline_id as pipelineId",
          "key",
          "name",
          "stage_order as order",
          "type",
          "tone",
          "description",
          "entry_criteria as entryCriteria",
          "exit_trigger as exitTrigger",
          "suggested_probability as suggestedProbability",
          "requires_next_action as requiresNextAction",
          "requires_expected_close_date as requiresExpectedCloseDate",
        ])
        .orderBy("stage_order", "asc")
        .execute();
      return pipelines.map((pipeline) => ({
        ...pipeline,
        stages: stages.filter((stage) => stage.pipelineId === pipeline.id),
      }));
    });
  }

  /**
   * Seed real do pipeline fixo "Vendas Diretas" (7 etapas, `prototype/packages/mock-data/
   * src/fixtures/pipeline.ts`) para uma organização nova — chamado por
   * `OrganizationsService.bootstrap()` dentro da MESMA transação (`trx` do pool
   * `cmcrm_bootstrap`, migration 0005 concede `insert` em `pipelines`/`stages` a esse role,
   * mesmo padrão de privilégio mínimo já usado para `organizations`/`users`/`teams` na Fase
   * 1). Organizações criadas ANTES desta fase foram seedadas uma vez pela própria migration
   * 0005 (loop sobre `organizations` existentes) — este método nunca roda para elas de novo.
   */
  async seedDefaultPipeline(trx: Transaction<Database>, organizationId: string): Promise<void> {
    // Achado 1.2 item 3 (doc 10 §6, repetido aqui): `INSERT ... RETURNING` exige privilégio
    // SELECT no Postgres além de INSERT — `cmcrm_bootstrap` só tem INSERT (privilégio
    // mínimo, migration 0005), então o id é gerado no lado da aplicação (mesmo padrão já
    // usado por `OrganizationsService.bootstrap` para `organizationId`), nunca via
    // `.returning()`.
    const pipelineId = randomUUID();
    await trx.insertInto("pipelines").values({ id: pipelineId, organization_id: organizationId, name: "Vendas Diretas", is_default: true }).execute();

    const stages: Array<{
      key: string;
      name: string;
      order: number;
      type: string;
      tone: string | null;
      probability: number;
      requiresNextAction: boolean;
      requiresExpectedCloseDate: boolean;
    }> = [
      { key: "novo-lead", name: "Novo Lead", order: 1, type: "aberta", tone: null, probability: 10, requiresNextAction: false, requiresExpectedCloseDate: false },
      { key: "qualificacao", name: "Qualificação", order: 2, type: "aberta", tone: null, probability: 25, requiresNextAction: false, requiresExpectedCloseDate: false },
      { key: "diagnostico", name: "Diagnóstico", order: 3, type: "aberta", tone: null, probability: 45, requiresNextAction: false, requiresExpectedCloseDate: false },
      { key: "proposta-enviada", name: "Proposta Enviada", order: 4, type: "aberta", tone: null, probability: 60, requiresNextAction: false, requiresExpectedCloseDate: false },
      { key: "negociacao", name: "Negociação", order: 5, type: "aberta", tone: null, probability: 80, requiresNextAction: true, requiresExpectedCloseDate: true },
      { key: "ganhas", name: "Ganha", order: 6, type: "ganha", tone: "success", probability: 100, requiresNextAction: false, requiresExpectedCloseDate: false },
      { key: "perdidas", name: "Perdida", order: 7, type: "perdida", tone: "danger", probability: 0, requiresNextAction: false, requiresExpectedCloseDate: false },
    ];

    await trx
      .insertInto("stages")
      .values(
        stages.map((stage) => ({
          organization_id: organizationId,
          pipeline_id: pipelineId,
          key: stage.key,
          name: stage.name,
          stage_order: stage.order,
          type: stage.type,
          tone: stage.tone,
          suggested_probability: stage.probability,
          requires_next_action: stage.requiresNextAction,
          requires_expected_close_date: stage.requiresExpectedCloseDate,
        })),
      )
      .execute();
  }
}
