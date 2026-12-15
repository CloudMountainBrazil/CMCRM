import { afterAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import type { AccountIntelligenceTemporalClientService } from "../../src/modules/account-intelligence/account-intelligence-temporal-client.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Obra F2 C4 (decisão do dono C4-6, 29/10/2026; migration 0093) — SOW/poder de compra
 * materializados de `account_intelligence_snapshots.sections` no MESMO ponto/transação que
 * `consolidateRun()` já grava `sections` (achado: não existe hoje nenhum escritor separado;
 * `consolidateRun` é o único `INSERT ... ON CONFLICT` da tabela fora da migration).
 *
 * Cobre a regra central (`AccountIntelligenceService.deriveSowPercent`): o agente
 * `inteligencia-conta` zera os QUATRO campos numéricos de `sowEstimate` quando não há base
 * real — um SOW real de 0% só zera `percent`. `purchasingPower.level` não tem sentinela
 * equivalente (categórico obrigatório) — materializa sempre que há análise.
 */
describe("AccountIntelligenceService.consolidateRun — SOW/poder de compra materializados (obra F2 C4)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  function buildOutput(overrides: Record<string, unknown> = {}) {
    return {
      executiveSummary: "Resumo real de teste.",
      sowEstimate: {
        percent: 36,
        potentialAnnual: 714201,
        currentAnnual: 187155,
        gap: 527046,
        rationale: "base real",
      },
      purchasingPower: { level: "alto", rationale: "faturamento real", basedOn: "CNPJ" },
      influenceMap: [],
      nextBestActions: [],
      meetingBriefing: { agenda: [], questions: [], watchOuts: [] },
      conversation: { topics: [], objections: [], sentiment: "sem_dado", sentimentEvidence: "" },
      evidence: "evidência real",
      confidence: 0.78,
      ...overrides,
    };
  }

  async function runConsolidation(
    org: Awaited<ReturnType<typeof createSyntheticOrg>>,
    admin: Awaited<ReturnType<typeof createSyntheticUser>>,
    companyId: string,
    output: Record<string, unknown>,
  ) {
    const db = getAppDb();
    const aiRuns = new AiRunsService(db);
    const facts = new AccountFactsService(db);
    const service = new AccountIntelligenceService(
      db,
      aiRuns,
      facts,
      // consolidateRun() nunca chama o cliente Temporal — mock vazio é seguro aqui.
      {} as unknown as AccountIntelligenceTemporalClientService,
    );
    const tenant = tenantOf(org, admin);
    const run = await aiRuns.create(tenant, {
      agentKey: "inteligencia-conta",
      triggerType: "manual",
      mode: "real",
      targetType: "company",
      targetId: companyId,
      createdByUserId: admin.id,
    });
    await aiRuns.complete(tenant, run.id, {
      status: "concluido",
      output,
      evidence: output.evidence as string,
      confidence: output.confidence as number,
      costUsd: 0.01,
    });
    const result = await service.consolidateRun(tenant, companyId, run.id);
    const row = await withTenant(db, tenant, (trx) =>
      trx
        .selectFrom("account_intelligence_snapshots")
        .select(["sow_percent as sowPercent", "purchasing_power_level as purchasingPowerLevel"])
        .where("company_id", "=", companyId)
        .executeTakeFirst(),
    );
    return { result, row };
  }

  it("SOW real (não sentinela) materializa o percentual; poder de compra materializa o nível", async () => {
    const org = await createSyntheticOrg("f2-c4-sow-real");
    const admin = await createSyntheticUser(org, "admin@f2-c4-sow-real.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa SOW real");

    const { result, row } = await runConsolidation(org, admin, companyId, buildOutput());

    expect(result.consolidated).toBe(true);
    expect(Number(row?.sowPercent)).toBe(36);
    expect(row?.purchasingPowerLevel).toBe("alto");

    await deleteSyntheticOrg(org.id);
  });

  it('sentinela "sem base" do agente (os quatro campos zerados) materializa sow_percent NULL — nunca 0', async () => {
    const org = await createSyntheticOrg("f2-c4-sow-sem-base");
    const admin = await createSyntheticUser(org, "admin@f2-c4-sow-sem-base.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa sem base de SOW");

    const { row } = await runConsolidation(
      org,
      admin,
      companyId,
      buildOutput({
        sowEstimate: {
          percent: 0,
          potentialAnnual: 0,
          currentAnnual: 0,
          gap: 0,
          rationale: "sem histórico de compras suficiente para estimar",
        },
      }),
    );

    expect(row?.sowPercent).toBeNull();
    // poder de compra é classificação categórica obrigatória — não some com o sentinela do SOW.
    expect(row?.purchasingPowerLevel).toBe("alto");

    await deleteSyntheticOrg(org.id);
  });

  it("SOW real de 0% (só percent zerado, base real presente) NÃO cai no sentinela — materializa 0, não NULL", async () => {
    const org = await createSyntheticOrg("f2-c4-sow-zero-real");
    const admin = await createSyntheticUser(org, "admin@f2-c4-sow-zero-real.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa SOW zero real");

    const { row } = await runConsolidation(
      org,
      admin,
      companyId,
      buildOutput({
        sowEstimate: {
          percent: 0,
          potentialAnnual: 50000,
          currentAnnual: 0,
          gap: 50000,
          rationale: "conta tem potencial real mas nunca comprou",
        },
      }),
    );

    expect(row?.sowPercent).not.toBeNull();
    expect(Number(row?.sowPercent)).toBe(0);

    await deleteSyntheticOrg(org.id);
  });

  it("empresa sem nenhuma análise: sem linha em account_intelligence_snapshots (sem_estimativa trivial)", async () => {
    const org = await createSyntheticOrg("f2-c4-sem-analise");
    const admin = await createSyntheticUser(org, "admin@f2-c4-sem-analise.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa sem análise nenhuma");

    const db = getAppDb();
    const row = await withTenant(db, tenantOf(org, admin), (trx) =>
      trx
        .selectFrom("account_intelligence_snapshots")
        .select(["sow_percent as sowPercent"])
        .where("company_id", "=", companyId)
        .executeTakeFirst(),
    );

    expect(row).toBeUndefined();

    await deleteSyntheticOrg(org.id);
  });
  it("run de OUTRA empresa: 404 e nada é consolidado na empresa do caminho (piloto 15/12)", async () => {
    const org = await createSyntheticOrg("f2-c4-run-alheio");
    const admin = await createSyntheticUser(org, "admin@f2-c4-run-alheio.test", "org_admin");
    const empresaA = await createSyntheticCompany(org, "Empresa A");
    const empresaB = await createSyntheticCompany(org, "Empresa B");
    const db = getAppDb();
    const aiRuns = new AiRunsService(db);
    const service = new AccountIntelligenceService(
      db,
      aiRuns,
      new AccountFactsService(db),
      {} as unknown as AccountIntelligenceTemporalClientService,
    );
    const tenant = tenantOf(org, admin);
    const runDeB = await aiRuns.create(tenant, {
      agentKey: "inteligencia-conta",
      triggerType: "manual",
      mode: "real",
      targetType: "company",
      targetId: empresaB,
      createdByUserId: admin.id,
    });
    await aiRuns.complete(tenant, runDeB.id, {
      status: "concluido",
      output: buildOutput(),
      evidence: "x",
      confidence: 0.5,
      costUsd: 0.01,
    });

    await expect(service.consolidateRun(tenant, empresaA, runDeB.id)).rejects.toThrow(
      /não encontrada/,
    );
    const snap = await withTenant(db, tenant, (trx) =>
      trx
        .selectFrom("account_intelligence_snapshots")
        .select("company_id")
        .where("company_id", "=", empresaA)
        .executeTakeFirst(),
    );
    expect(snap).toBeUndefined();

    await deleteSyntheticOrg(org.id);
  });
});
