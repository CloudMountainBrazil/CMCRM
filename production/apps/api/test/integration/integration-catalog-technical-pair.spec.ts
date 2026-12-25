import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IntegrationCatalogService } from "../../src/modules/integrations/integration-catalog.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CMCRM-035 (QA F2, 08/11/2026, unidade U-CRMB-25): `GET /integrations/catalog` ("Outras
 * integrações") passou a devolver `technicalPair` para a entrada `presales` — o MESMO par
 * técnico que a aba dedicada do PreSales mostra (`avaliarEstadoDoPar()`, packages/db), em vez
 * de a aba só saber falar do interruptor comercial (`configured`/`enabled`). Sem par declarado
 * nesta instalação de teste, o resultado honesto é "não integrado" com o motivo de ausência de
 * chave — nunca `null` silencioso, que é o que a tela de antes da correção não tinha de onde
 * tirar.
 */
describe("IntegrationCatalogService.getCatalog — technicalPair (CMCRM-035)", () => {
  let org: SyntheticOrg;
  let service: IntegrationCatalogService;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase02-presales-technical-pair");
    service = new IntegrationCatalogService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("entrada 'presales' carrega technicalPair com o par técnico real (sem par declarado: não integrado, motivo honesto)", async () => {
    const catalog = await service.getCatalog(tenantOf(org));
    const presales = catalog.integrations.find((entry) => entry.key === "presales");

    expect(presales).toBeDefined();
    expect(presales?.technicalPair).not.toBeNull();
    expect(presales?.technicalPair?.integrated).toBe(false);
    expect(presales?.technicalPair?.motivo).toContain(
      "Nenhuma ligação com o CMPCP foi criada no CMSaaS para esta instalação",
    );
  });

  it("entradas que não são 'presales' continuam com technicalPair null (conceito exclusivo do par PreSales)", async () => {
    const catalog = await service.getCatalog(tenantOf(org));
    const googleEmail = catalog.integrations.find((entry) => entry.key === "google_email");

    expect(googleEmail).toBeDefined();
    expect(googleEmail?.technicalPair).toBeNull();
    // CRM-F3N: a Econodata não configurada não é devolvida (ver crm-f3n-econodata-escondida).
    expect(catalog.integrations.find((entry) => entry.key === "econodata")).toBeUndefined();
  });
});
