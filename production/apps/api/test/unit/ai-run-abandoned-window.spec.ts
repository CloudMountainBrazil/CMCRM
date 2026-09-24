import { afterAll, describe, expect, it } from "vitest";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { JobsService } from "../../src/modules/jobs/jobs.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Mesmo valor de `ABANDONED_JOB_WINDOW_MS` (`jobs.service.ts`) — repetido aqui de propósito
 * (não importado): o teste precisa continuar vermelho se alguém trocar o número no serviço sem
 * perceber que mudou o comportamento medido (30min, `06-LICOES.md`, achado de 24/09/2026).
 */
const ABANDONED_WINDOW_MS = 30 * 60_000;

async function insertAiRun(params: {
  orgId: string;
  agentKey: string;
  status: string;
  startedAt: Date;
  createdByUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  inputSnapshot?: Record<string, unknown>;
}): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("ai_runs")
    .values({
      organization_id: params.orgId,
      agent_key: params.agentKey,
      trigger_type: "manual",
      mode: "real",
      target_type: params.targetType ?? null,
      target_id: params.targetId ?? null,
      status: params.status,
      created_by_user_id: params.createdByUserId ?? null,
      started_at: params.startedAt.toISOString(),
      input_snapshot:
        params.inputSnapshot !== undefined ? JSON.stringify(params.inputSnapshot) : null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

function buildAccountIntelligenceService(): AccountIntelligenceService {
  // `AccountIntelligenceTemporalClientService` só é usado por `enrich()`/`ask()` (dispara o
  // agente real) — `getPanel()`, que é o que este spec exercita, nunca chama o Temporal.
  return new AccountIntelligenceService(
    getAppDb(),
    new AiRunsService(getAppDb()),
    new AccountFactsService(getAppDb()),
    null as never,
  );
}

/**
 * Mesma janela de abandono que `job_runs` já tinha (Fase 1 do doc 19), agora também em
 * `ai_runs` — achado do dono, 24/09/2026: um worker do Temporal derrubado no meio deixa a
 * linha presa em `em_execucao` para sempre, e sem esta janela o rodapé (`JobsService.
 * listMyActiveAiJobs`) e o painel de Inteligência da conta (`AccountIntelligenceService.
 * getPanel`) mostram essa execução morta como se estivesse em curso indefinidamente.
 */
describe("Janela de abandono de ai_runs (worker morto no meio) — doc 06-LICOES.md, 24/09/2026", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("rodapé: execução em_execucao recente continua aparecendo; mais velha que a janela some", async () => {
    const org = await createSyntheticOrg("abandoned-ai-window-footer");
    const user = await createSyntheticUser(
      org,
      "user@abandoned-ai-window-footer.test",
      "org_admin",
    );
    const recentRunId = await insertAiRun({
      orgId: org.id,
      agentKey: "inteligencia-conta",
      status: "em_execucao",
      startedAt: new Date(Date.now() - 60_000),
      createdByUserId: user.id,
    });
    const abandonedRunId = await insertAiRun({
      orgId: org.id,
      agentKey: "inteligencia-conta",
      status: "em_execucao",
      startedAt: new Date(Date.now() - ABANDONED_WINDOW_MS - 60_000),
      createdByUserId: user.id,
    });

    const jobs = new JobsService(getAppDb());
    const rows = await jobs.listMyActiveAiJobs(tenantOf(org, user), user.email);
    const ids = rows.map((row) => row.id);

    expect(ids).toContain(recentRunId);
    expect(ids).not.toContain(abandonedRunId);

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("tela: execução em_execucao mais velha que a janela vira 'abandonada' no painel", async () => {
    const org = await createSyntheticOrg("abandoned-ai-window-panel-old");
    const admin = await createSyntheticUser(
      org,
      "admin@abandoned-ai-window-panel-old.test",
      "org_admin",
    );
    const companyId = await createSyntheticCompany(org, "Empresa com execução abandonada");
    const abandonedRunId = await insertAiRun({
      orgId: org.id,
      agentKey: "inteligencia-conta",
      status: "em_execucao",
      startedAt: new Date(Date.now() - ABANDONED_WINDOW_MS - 60_000),
      targetType: "company",
      targetId: companyId,
      inputSnapshot: { companyId },
    });

    const service = buildAccountIntelligenceService();
    const panel = await service.getPanel(tenantOf(org, admin), admin.email, companyId);

    expect(panel.run?.id).toBe(abandonedRunId);
    expect(panel.run?.status).toBe("abandonada");

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("tela: execução em_execucao recente continua 'em_execucao' no painel (não é declarada abandonada cedo demais)", async () => {
    const org = await createSyntheticOrg("abandoned-ai-window-panel-recent");
    const admin = await createSyntheticUser(
      org,
      "admin@abandoned-ai-window-panel-recent.test",
      "org_admin",
    );
    const companyId = await createSyntheticCompany(org, "Empresa com execução recente");
    const recentRunId = await insertAiRun({
      orgId: org.id,
      agentKey: "inteligencia-conta",
      status: "em_execucao",
      startedAt: new Date(Date.now() - 60_000),
      targetType: "company",
      targetId: companyId,
      inputSnapshot: { companyId },
    });

    const service = buildAccountIntelligenceService();
    const panel = await service.getPanel(tenantOf(org, admin), admin.email, companyId);

    expect(panel.run?.id).toBe(recentRunId);
    expect(panel.run?.status).toBe("em_execucao");

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });
});
