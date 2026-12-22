import { randomBytes } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { encryptSecret } from "integrations-security";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { EnrichmentModule } from "../../src/modules/enrichment/enrichment.module.js";
import {
  DECISION_MAKERS_NOTICE_VERSION,
  EnrichmentService,
} from "../../src/modules/enrichment/enrichment.service.js";
import { IntegrationCatalogService } from "../../src/modules/integrations/integration-catalog.service.js";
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
} from "../helpers/test-db.js";

process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/**
 * CRM-F3N, item 2 (ordem do dono, 07/12/2026: "Só não mostrar"). A Econodata fica no código, mas
 * enquanto a organização não a configurou ela não é falha nem aparece em tela:
 *  - a consulta pública completa termina `concluido`, sem mensagem de Econodata (antes: `parcial`
 *    com "Econodata não configurada para esta organização");
 *  - a entrada do catálogo de Administração › Integrações não é devolvida.
 * Com a Econodata configurada, o comportamento anterior fica: falha real dela = `parcial`, e a
 * entrada aparece no catálogo.
 */
describe("CRM-F3N — Econodata escondida enquanto não configurada", () => {
  const CNPJ = "47960950000121";
  const CHAVE_ORIGINAL = process.env.CMSAAS_INSTALLATION_API_KEY;
  const stampa = { provider: "opencnpj", fetched_at: "2026-10-28T15:23:55.432Z" };
  const corpoDoProxy = {
    success: true,
    status: "found",
    cnpj: CNPJ,
    dataset: "cadastro",
    fields: {
      razao_social: { value: "Magazine Luiza S/A", ...stampa },
      situacao_cadastral: { value: "Ativa", ...stampa },
      capital_social: { value: "1.000.000,00", ...stampa },
      matriz_filial: { value: "Matriz", ...stampa },
    },
    served_from_cache: true,
    stale: false,
  };

  let semEconodata: SyntheticOrg;
  const enviadoAEconodata: string[] = [];
  let comEconodata: SyntheticOrg;
  let service: EnrichmentService;
  let catalogo: IntegrationCatalogService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    const fetchReal = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const url = String(input);
        if (url.endsWith("/api/data-proxy/cnpj")) {
          return new Response(JSON.stringify(corpoDoProxy), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        // Qualquer chamada à API da Econodata falha: só a organização configurada chega aqui.
        if (url.includes("econodata")) {
          enviadoAEconodata.push(`${url} ${typeof init?.body === "string" ? init.body : ""}`);
          return new Response("indisponível", { status: 503 });
        }
        return fetchReal(input, init);
      }),
    );
    semEconodata = await createSyntheticOrg("f3n-sem-econodata");
    comEconodata = await createSyntheticOrg("f3n-com-econodata");
    await getMigratorDb()
      .insertInto("integration_settings")
      .values({
        organization_id: comEconodata.id,
        integration_key: "econodata",
        enabled: true,
        config: JSON.stringify({}),
        secret_ciphertext: encryptSecret(JSON.stringify({ apiKey: "ek_test_f3n" })),
        configured_at: new Date().toISOString(),
      } as never)
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        EnrichmentModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(EnrichmentService);
    catalogo = new IntegrationCatalogService(getAppDb());
  }, 30000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (CHAVE_ORIGINAL === undefined) delete process.env.CMSAAS_INSTALLATION_API_KEY;
    else process.env.CMSAAS_INSTALLATION_API_KEY = CHAVE_ORIGINAL;
    await app?.close();
    await deleteSyntheticOrg(comEconodata.id);
    await deleteSyntheticOrg(semEconodata.id);
    await closeTestDbConnections();
  });

  it("NÃO configurada: a consulta pública completa é 'concluido' e não cita a Econodata", async () => {
    const empresa = await createSyntheticCompany(semEconodata, "Empresa sem Econodata", {
      taxId: CNPJ,
    });
    const run = await service.enrichCompany(tenantOf(semEconodata), empresa, { trigger: "manual" });
    expect(run.status).toBe("concluido");
    expect(run.sources).toEqual(["brasilapi"]);
    expect(run.errorMessage ?? "").not.toMatch(/econodata/i);
    const quota = await service.getQuota(tenantOf(semEconodata));
    expect(quota.econodataConfigured).toBe(false);
  }, 20000);

  it("NÃO configurada: o catálogo de Integrações não devolve a Econodata", async () => {
    const lista = await catalogo.getCatalog(tenantOf(semEconodata));
    expect(lista.integrations.some((e) => e.key === "econodata")).toBe(false);
    // as demais entradas continuam lá
    expect(lista.integrations.some((e) => e.key === "presales")).toBe(true);
  });

  it("configurada: falha real da Econodata continua 'parcial' e o catálogo mostra a entrada", async () => {
    const empresa = await createSyntheticCompany(comEconodata, "Empresa com Econodata", {
      taxId: CNPJ,
    });
    const run = await service.enrichCompany(tenantOf(comEconodata), empresa, { trigger: "manual" });
    expect(run.status).toBe("parcial");
    expect(run.errorMessage ?? "").toMatch(/^Econodata:/);
    const quota = await service.getQuota(tenantOf(comEconodata));
    expect(quota.econodataConfigured).toBe(true);
    const lista = await catalogo.getCatalog(tenantOf(comEconodata));
    expect(lista.integrations.some((e) => e.key === "econodata")).toBe(true);
  }, 20000);

  it("N014: decisores nascem desligados — o bucket de pessoas não é pedido", async () => {
    expect((await service.getQuota(tenantOf(comEconodata))).decisionMakersEnabled).toBe(false);
    const empresa = await createSyntheticCompany(comEconodata, "Empresa decisores off", {
      taxId: CNPJ,
    });
    enviadoAEconodata.length = 0;
    const run = await service.enrichCompany(tenantOf(comEconodata), empresa, { trigger: "manual" });
    expect(run.buckets).not.toContain("contatosAvancados");
    expect(enviadoAEconodata.join("\n")).toContain("cadastro");
    expect(enviadoAEconodata.join("\n")).not.toContain("contatosAvancados");
  }, 20000);

  it("N014: ligar exige o aviso aceito; ligado, o bucket volta a ser pedido", async () => {
    await expect(
      service.updateQuotaSettings(tenantOf(comEconodata), { decisionMakersEnabled: true }),
    ).rejects.toThrow(/aviso/);
    const linhas = () =>
      getMigratorDb()
        .selectFrom("audit_log")
        .select([
          "action",
          "actor_user_id",
          "created_at",
          "changes",
          sql<string>`xmin::text`.as("transacao"),
        ])
        .where("organization_id", "=", comEconodata.id)
        .where("entity_table", "=", "organizations")
        .orderBy("created_at")
        .execute();
    const aceites = async () =>
      (await linhas()).filter((l) => l.action === "enrichment.decision_makers.notice_accepted");
    expect(await aceites()).toEqual([]); // a recusa acima não registra aceite

    const admin = await createSyntheticUser(comEconodata, "aceite@f3n.test", "org_admin");
    const q = await service.updateQuotaSettings(tenantOf(comEconodata, admin), {
      decisionMakersEnabled: true,
      supplierNoticeAccepted: true,
    });
    expect(q.decisionMakersEnabled).toBe(true);

    // quem, quando e qual texto; na mesma transação da mudança da opção
    const [aceite, ...resto] = await aceites();
    expect(resto).toEqual([]);
    expect(aceite?.actor_user_id).toBe(admin.id);
    expect(aceite?.created_at).toBeInstanceOf(Date);
    expect(aceite?.changes).toEqual({
      evento: { notice_version: DECISION_MAKERS_NOTICE_VERSION },
    });
    const daTransacao = (await linhas()).filter((l) => l.transacao === aceite?.transacao);
    expect(daTransacao).toHaveLength(2); // o aceite e a mudança da opção (gatilho)
    const empresa = await createSyntheticCompany(comEconodata, "Empresa decisores on", {
      taxId: CNPJ,
    });
    enviadoAEconodata.length = 0;
    await service.enrichCompany(tenantOf(comEconodata), empresa, { trigger: "manual" });
    expect(enviadoAEconodata.join("\n")).toContain("contatosAvancados");
  }, 20000);
});
