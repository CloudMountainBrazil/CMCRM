import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { ReadAiService } from "../../src/modules/integrations/readai/read-ai.service.js";

/**
 * Fase 7 do doc 14 — integração real (banco de teste, RLS real via `withTenant`) do caminho de
 * match MANUAL de `ReadAiService`. Cobre exatamente o que o plano pede como crítico:
 *
 * 1. reunião nova (sem reunião interna correspondente) cria `meetings` real e dispara o agente
 *    `reunioes` UMA vez;
 * 2. reunião que JÁ tinha sido processada internamente (`meetings.briefing_summary` preenchido)
 *    é reaproveitada como `has_dual_analysis: true`, o briefing interno NUNCA é sobrescrito, e
 *    o agente NÃO é disparado de novo (regra de dedup de custo do plano);
 * 3. idempotência do upsert por `(organization_id, external_meeting_id)`;
 * 4. reunião descartada/já associada não pode ser reprocessada.
 *
 * `CompaniesService`/`OpportunitiesService` (validação de posse cross-módulo) e
 * `ReadAiTemporalClientService` (I/O externo real de Temporal) são mockados — mesmo padrão já
 * usado em `ai-approval-decision.listener.spec.ts` para dependências de fora do que o teste
 * quer provar; TUDO que toca `readai_meetings`/`meetings`/`ai_runs` roda contra o Postgres de
 * teste real, RLS real, não simulado.
 */
describe("ReadAiService.match — has_dual_analysis e dedup real (integração)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let opportunityId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase07-readai");
    user = await createSyntheticUser(org, "admin@readai.fase07.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Cliente Read.ai (Fase 7)");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade Read.ai");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  function makeService() {
    const temporalMock = {
      startAgentRun: vi.fn().mockResolvedValue(undefined),
      startIngestWorkflow: vi.fn().mockResolvedValue(undefined),
    };
    const companiesMock = { findById: vi.fn().mockResolvedValue({ id: companyId }) };
    const opportunitiesMock = {
      findById: vi.fn().mockResolvedValue({ id: opportunityId, companyId, stageId: stage.stageId }),
    };
    const service = new ReadAiService(
      getAppDb(),
      companiesMock as never,
      opportunitiesMock as never,
      temporalMock as never,
    );
    return { service, temporalMock };
  }

  async function insertReadaiMeeting(externalId: string) {
    return withTenant(getAppDb(), tenantOf(org, user), (trx) =>
      trx
        .insertInto("readai_meetings")
        .values({
          organization_id: org.id,
          external_meeting_id: externalId,
          summary: "Cliente pediu desconto e mencionou o concorrente.",
          participants: JSON.stringify([{ name: "Maria Silva", role: "Decisora" }]),
          topics: JSON.stringify([{ label: "Preço acima do orçamento", isObjection: true }]),
          action_items: JSON.stringify([{ text: "Enviar nova proposta" }]),
        })
        .returning(["id"])
        .executeTakeFirstOrThrow(),
    );
  }

  it("sem reunião interna correspondente: cria meetings real com o resumo composto e dispara o agente 1x", async () => {
    const row = await insertReadaiMeeting("ext-sem-dupla-analise");
    const { service, temporalMock } = makeService();

    const result = await service.match(tenantOf(org, user), user.email, row.id, {
      companyId,
      opportunityId,
    });

    expect(result.hasDualAnalysis).toBe(false);
    expect(temporalMock.startAgentRun).toHaveBeenCalledTimes(1);

    const meeting = await withTenant(getAppDb(), tenantOf(org, user), (trx) =>
      trx
        .selectFrom("meetings")
        .select(["record_kind as recordKind", "status", "briefing_summary as briefingSummary"])
        .where("id", "=", result.meetingId)
        .executeTakeFirstOrThrow(),
    );
    expect(meeting.recordKind).toBe("reuniao");
    expect(meeting.status).toBe("processada");
    expect(meeting.briefingSummary).toContain("Maria Silva");
    expect(meeting.briefingSummary).toContain("Preço acima do orçamento");
  });

  it("reunião JÁ processada internamente: has_dual_analysis=true, briefing interno preservado, agente NÃO dispara de novo", async () => {
    const internalMeetingId = await withTenant(getAppDb(), tenantOf(org, user), async (trx) => {
      const inserted = await trx
        .insertInto("meetings")
        .values({
          organization_id: org.id,
          title: "Reunião processada pelo pipeline interno do CMCRM",
          kind: "externa",
          record_kind: "reuniao",
          company_id: companyId,
          opportunity_id: opportunityId,
          scheduled_at: new Date().toISOString(),
          status: "processada",
          briefing_summary: "Resumo interno real já gerado pelo CMCRM.",
          briefing_action_items: ["Item interno real"],
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      return inserted.id;
    });

    const row = await insertReadaiMeeting("ext-com-dupla-analise");
    const { service, temporalMock } = makeService();

    const result = await service.match(tenantOf(org, user), user.email, row.id, {
      companyId,
      opportunityId,
    });

    expect(result.hasDualAnalysis).toBe(true);
    expect(result.meetingId).toBe(internalMeetingId);
    expect(temporalMock.startAgentRun).not.toHaveBeenCalled();

    const meeting = await withTenant(getAppDb(), tenantOf(org, user), (trx) =>
      trx
        .selectFrom("meetings")
        .select(["briefing_summary as briefingSummary"])
        .where("id", "=", internalMeetingId)
        .executeTakeFirstOrThrow(),
    );
    expect(meeting.briefingSummary).toBe("Resumo interno real já gerado pelo CMCRM.");
  });

  it("upsert idempotente por (organization_id, external_meeting_id): reentrega do webhook nunca duplica a linha", async () => {
    const externalId = "ext-idempotente";
    const upsert = () =>
      withTenant(getAppDb(), tenantOf(org, user), (trx) =>
        trx
          .insertInto("readai_meetings")
          .values({ organization_id: org.id, external_meeting_id: externalId, summary: "v1" })
          .onConflict((oc) =>
            oc.columns(["organization_id", "external_meeting_id"]).doUpdateSet({ summary: "v2" }),
          )
          .returning(["id"])
          .executeTakeFirstOrThrow(),
      );

    const first = await upsert();
    const second = await upsert();
    expect(second.id).toBe(first.id);

    const rows = await withTenant(getAppDb(), tenantOf(org, user), (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select(["id", "summary"])
        .where("external_meeting_id", "=", externalId)
        .execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toBe("v2");
  });

  it("discard marca status='descartada'", async () => {
    const row = await insertReadaiMeeting("ext-para-descartar");
    const { service } = makeService();
    const discarded = await service.discard(tenantOf(org, user), user.email, row.id);
    expect(discarded.status).toBe("descartada");
  });

  it("reunião já associada não pode ser matched de novo", async () => {
    const row = await insertReadaiMeeting("ext-ja-associada");
    const { service } = makeService();
    await service.match(tenantOf(org, user), user.email, row.id, { companyId, opportunityId });
    await expect(
      service.match(tenantOf(org, user), user.email, row.id, { companyId, opportunityId }),
    ).rejects.toThrow(/já está associada/);
  });
});
