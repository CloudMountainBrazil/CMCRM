import { HttpException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import type { AccountIntelligenceTemporalClientService } from "../../src/modules/account-intelligence/account-intelligence-temporal-client.service.js";
import { AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT } from "../../src/modules/account-intelligence/auto-analysis-limit.js";
import { AiAgentsService } from "../../src/modules/ai-agents/ai-agents.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-Q3 (b), decisão do dono (15/12/2026): o enriquecimento automático de empresa por IA tem
 * limite POR USUÁRIO, "configurável no painel de controle", com valor padrão visível e auditado;
 * a pausa de 10 minutos por empresa continua.
 */
describe("CRM-Q3 (b): limite de análises automáticas de IA por usuário", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let outro: SyntheticUser;
  let service: AccountIntelligenceService;
  let ajustes: AiAgentsService;
  const startRun = vi.fn(async () => undefined);

  async function novaEmpresa(nome: string) {
    const id = await createSyntheticCompany(org, nome);
    const ref = { id, taxId: null, domain: null, name: nome } as const;
    return ref;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("q3-limite-auto");
    admin = await createSyntheticUser(org, "admin@q3-limite.test", "org_admin");
    outro = await createSyntheticUser(org, "outro@q3-limite.test", "org_admin");
    const db = getAppDb();
    const aiRuns = new AiRunsService(db);
    service = new AccountIntelligenceService(db, aiRuns, new AccountFactsService(db), {
      startRun,
    } as unknown as AccountIntelligenceTemporalClientService);
    ajustes = new AiAgentsService(db, {} as never, {} as never, {} as never, aiRuns, {} as never);
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("o padrão é 20 por usuário e aparece na tela de configuração", async () => {
    const s = await ajustes.getOrgSettings(tenantOf(org, admin));
    expect(s.autoAnalysisPerUserDaily).toBe(20);
    expect(s.autoAnalysisPerUserDailyDefault).toBe(AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT);
    expect(AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT).toBe(20);
  });

  it("no teto, a análise automática do usuário é recusada (429); outro usuário e o manual seguem", async () => {
    const atualizado = await ajustes.updateOrgSettings(tenantOf(org, admin), {
      autoAnalysisPerUserDaily: 2,
    });
    expect(atualizado.autoAnalysisPerUserDaily).toBe(2);

    const e1 = await novaEmpresa("Q3 auto 1");
    const e2 = await novaEmpresa("Q3 auto 2");
    const e3 = await novaEmpresa("Q3 auto 3");
    await service.enrich(tenantOf(org, admin), admin.email, e1, "automatico");
    await service.enrich(tenantOf(org, admin), admin.email, e2, "automatico");
    expect(startRun).toHaveBeenCalledTimes(2);

    const terceira = service.enrich(tenantOf(org, admin), admin.email, e3, "automatico");
    await expect(terceira).rejects.toBeInstanceOf(HttpException);
    await expect(terceira).rejects.toMatchObject({ status: 429 });
    await expect(terceira).rejects.toThrow(/limite de análises automáticas de IA por usuário/);
    expect(startRun).toHaveBeenCalledTimes(2);

    // Outro usuário tem o próprio contador.
    await service.enrich(tenantOf(org, outro), outro.email, e3, "automatico");
    expect(startRun).toHaveBeenCalledTimes(3);

    // O botão manual não entra nesta conta (tem a pausa de 10 min por empresa).
    const e4 = await novaEmpresa("Q3 manual");
    await service.enrich(tenantOf(org, admin), admin.email, e4, "manual");
    expect(startRun).toHaveBeenCalledTimes(4);
  });

  it("0 desliga o automático; execuções com mais de 24 horas saem da conta", async () => {
    await ajustes.updateOrgSettings(tenantOf(org, admin), { autoAnalysisPerUserDaily: 0 });
    const e = await novaEmpresa("Q3 zero");
    await expect(
      service.enrich(tenantOf(org, admin), admin.email, e, "automatico"),
    ).rejects.toMatchObject({ status: 429 });

    // Execuções com mais de 24h saem da conta: envelhece as do admin e libera de novo.
    await ajustes.updateOrgSettings(tenantOf(org, admin), { autoAnalysisPerUserDaily: 2 });
    await getMigratorDb()
      .updateTable("ai_runs")
      .set({ created_at: new Date(Date.now() - 25 * 3600_000).toISOString() } as never)
      .where("organization_id", "=", org.id)
      .where("created_by_user_id", "=", admin.id)
      .execute();
    const nova = await novaEmpresa("Q3 janela");
    await service.enrich(tenantOf(org, admin), admin.email, nova, "automatico");
    expect(startRun).toHaveBeenCalledTimes(5);
  });

  it("a mudança do limite fica na trilha de auditoria (audit_log da organização)", async () => {
    await ajustes.updateOrgSettings(tenantOf(org, admin), { autoAnalysisPerUserDaily: 7 });
    const trilha = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["changes", "actor_user_id"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "organizations")
      .orderBy("created_at", "desc")
      .execute();
    expect(JSON.stringify(trilha)).toContain("ai_auto_analysis_per_user_daily");
  });

  it("valor acima de 1000 é recusado pelo banco", async () => {
    await expect(
      getMigratorDb()
        .updateTable("organizations")
        .set({ ai_auto_analysis_per_user_daily: 1001 })
        .where("id", "=", org.id)
        .execute(),
    ).rejects.toThrow();
  });
});
