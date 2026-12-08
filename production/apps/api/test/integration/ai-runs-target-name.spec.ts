import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CRM-FINAL1 D8: a lista de execuções de IA traz o NOME do alvo (a tela não pede mais cada alvo
 * por id: alvo apagado dava 404 no console). Alvo inexistente ou de outra organização → `null`.
 */
describe("AiRunsService.list — targetName (CRM-FINAL1 D8)", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let empresaId: string;
  let empresaAlheiaId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("final1-runs");
    outra = await createSyntheticOrg("final1-runs-outra");
    empresaId = await createSyntheticCompany(org, "Acme Ltda");
    empresaAlheiaId = await createSyntheticCompany(outra, "Empresa de Outra Org");
    const inserir = (organizationId: string, targetType: string, targetId: string | null) =>
      getMigratorDb()
        .insertInto("ai_runs")
        .values({
          organization_id: organizationId,
          agent_key: "qualidade-crm",
          target_type: targetType,
          target_id: targetId,
        })
        .execute();
    await inserir(org.id, "company", empresaId);
    await inserir(org.id, "opportunity", "00000000-0000-4000-8000-000000000001");
    await inserir(org.id, "company", empresaAlheiaId);
    await inserir(org.id, "other", "00000000-0000-4000-8000-000000000002");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("nomeia o que existe e devolve null para apagado, alheio e tipo sem leitura", async () => {
    const runs = await new AiRunsService(getAppDb()).list(tenantOf(org));
    const porAlvo = new Map(runs.map((r) => [`${r.targetType}:${r.targetId}`, r.targetName]));
    expect(porAlvo.get(`company:${empresaId}`)).toBe("Acme Ltda");
    expect(porAlvo.get("opportunity:00000000-0000-4000-8000-000000000001")).toBeNull();
    expect(porAlvo.get(`company:${empresaAlheiaId}`)).toBeNull();
    expect(porAlvo.get("other:00000000-0000-4000-8000-000000000002")).toBeNull();
  });
});
