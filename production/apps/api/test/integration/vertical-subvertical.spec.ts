import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { aplicarChaveDaLicenca, withTenant } from "db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sincronizarCatalogoDeVerticais } from "../../../../infra/temporal/src/presales/vertical-catalog.js";
import { DbModule } from "../../src/db/db.module.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { OpportunityEnrichmentSuggestionsService } from "../../src/modules/opportunities/opportunity-enrichment-suggestions.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { MODOS_DE_ORIENTACAO } from "../../src/modules/presales/presales-sheet.js";
import { VerticalsService } from "../../src/modules/verticals/verticals.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** 0174 — vertical e subvertical: isolamento no banco, catálogo, oportunidade, envio, IA, relatório. */
const par = { pairId: "par-de-teste" } as VerifiedPair;

describe("vertical e subvertical da oportunidade", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let catalogo: VerticalsService;
  let opps: OpportunitiesService;
  let analytics: AnalyticsService;
  let inbound: PresalesInboundService;
  let sugestoes: OpportunityEnrichmentSuggestionsService;
  let envio: PresalesService;
  let saude: string;
  let hospitais: string;
  let varejo: string;
  let fechar: () => Promise<void>;
  const db = () => getMigratorDb();
  const tenant = () => tenantOf(org, admin);

  const novaOpp = (name: string, extra: Record<string, unknown> = {}) =>
    opps.create(tenant(), admin.email, { name, companyId, ...extra } as never);

  const linha = (id: string) =>
    db()
      .selectFrom("opportunities")
      .select(["vertical", "vertical_id", "subvertical_id"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  const ficha = (extra: Record<string, unknown> = {}) => ({
    title: "Projeto",
    vertical: "",
    description: "Escopo",
    deadline: "2030-01-01",
    proposal_validity_date: "2030-02-01",
    ai_orientation_mode: MODOS_DE_ORIENTACAO[0],
    ...extra,
  });

  const enviar = async (opportunityId: string, extra: Record<string, unknown> = {}) => {
    const r = await envio.criarDemanda(tenant(), admin.email, opportunityId, {
      sheet: ficha(extra) as never,
      documentIds: [],
      clientRequestId: randomUUID(),
      baseSequence: (
        await db()
          .selectFrom("presales_demands")
          .select("id")
          .where("opportunity_id", "=", opportunityId)
          .execute()
      ).length,
    });
    const demanda = await db()
      .selectFrom("presales_demands")
      .select(["sheet"])
      .where("id", "=", r.id)
      .executeTakeFirstOrThrow();
    return demanda.sheet as unknown as Record<string, string>;
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("vertical");
    outra = await createSyntheticOrg("vertical-outra");
    admin = await createSyntheticUser(org, "admin@vertical.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa Vertical");

    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        AnalyticsModule,
        PresalesInboundModule,
      ],
    }).compile();
    await ref.init();
    fechar = () => ref.close();
    opps = ref.get(OpportunitiesService, { strict: false });
    analytics = ref.get(AnalyticsService, { strict: false });
    inbound = ref.get(PresalesInboundService, { strict: false });
    const temporal = {
      entregarDemanda: async () => undefined,
    };
    catalogo = new VerticalsService(getAppDb());
    sugestoes = new OpportunityEnrichmentSuggestionsService(getAppDb(), opps);
    envio = new PresalesService(
      getAppDb(),
      temporal as never,
      { emit: () => true } as never,
      {} as never,
      {} as never,
    );
    Object.assign(envio, {
      status: async () => ({ integrado: true, motivo: null }),
      resolverPairId: async () => "par-de-teste",
    });
  }, 60000);

  afterAll(async () => {
    await fechar?.();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("organização sem nenhuma vertical: o cadastro funciona e o envio pede a primeira", async () => {
    const op = await novaOpp("Sem catálogo");
    expect(op.verticalId).toBeNull();
    await expect(enviar(op.id, { vertical: "Saúde" })).rejects.toMatchObject({
      response: { code: "VERTICAL_CATALOG_EMPTY" },
    });
  });

  it("catálogo: cria, recusa nome repetido sem acento/caixa, sobe a versão e avisa o envio", async () => {
    saude = (await catalogo.create(tenant(), { name: "Saúde" })).id;
    hospitais = (await catalogo.create(tenant(), { name: "Hospitais" }, saude)).id;
    varejo = (await catalogo.create(tenant(), { name: "Varejo" })).id;
    await expect(catalogo.create(tenant(), { name: "  SAUDE " })).rejects.toMatchObject({
      status: 409,
    });
    const estado = await db()
      .selectFrom("vertical_catalog_state")
      .select("version")
      .where("organization_id", "=", org.id)
      .executeTakeFirstOrThrow();
    expect(Number(estado.version)).toBe(3);
    const naFila = await getMigratorDb()
      .selectFrom("presales_update_sends")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("kind", "=", "verticais")
      .where("done_at", "is", null)
      .execute();
    expect(naFila).toHaveLength(1);
  });

  it("o banco recusa item de outra organização e subvertical de outra vertical", async () => {
    const alheia = await db()
      .insertInto("verticals")
      .values({ organization_id: outra.id, name: "Alheia", name_key: "alheia" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const op = await createSyntheticOpportunity(org, companyId, stage, "Isolamento");
    const gravar = (v: string | null, s: string | null) =>
      db()
        .updateTable("opportunities")
        .set({ vertical_id: v, subvertical_id: s })
        .where("id", "=", op)
        .execute();
    await expect(gravar(alheia.id, null)).rejects.toMatchObject({ code: "23503" });
    await expect(gravar(varejo, hospitais)).rejects.toMatchObject({ code: "23503" });
    await expect(gravar(null, hospitais)).rejects.toMatchObject({ code: "23514" });
    const visiveis = await withTenant(getAppDb(), tenant(), (trx) =>
      trx.selectFrom("verticals").select("organization_id").execute(),
    );
    expect(new Set(visiveis.map((v) => v.organization_id))).toEqual(new Set([org.id]));
  });

  it("oportunidade: grava, filtra, trocar a vertical limpa a subvertical; usado não se exclui", async () => {
    const op = await novaOpp("Com vertical", { verticalId: saude, subverticalId: hospitais });
    expect(op).toMatchObject({ verticalName: "Saúde", subverticalName: "Hospitais" });

    const filtradas = await opps.list(
      tenant(),
      admin.email,
      undefined,
      undefined,
      undefined,
      undefined,
      saude,
    );
    expect(filtradas.map((o) => o.id)).toEqual([op.id]);
    const sem = await opps.list(
      tenant(),
      admin.email,
      undefined,
      undefined,
      undefined,
      undefined,
      "sem",
    );
    expect(sem.map((o) => o.id)).not.toContain(op.id);

    await expect(catalogo.remove(tenant(), saude, hospitais)).rejects.toMatchObject({
      status: 409,
    });
    await expect(catalogo.remove(tenant(), saude)).rejects.toMatchObject({ status: 409 });

    // Desativada continua salvável em quem já a tem, e não entra em escolha nova.
    await catalogo.update(tenant(), { isActive: false }, saude, hospitais);
    await opps.update(tenant(), admin.email, op.id, {
      subverticalId: hospitais,
      name: "Mesmo item",
    });
    await expect(
      novaOpp("Nova", { verticalId: saude, subverticalId: hospitais }),
    ).rejects.toMatchObject({ status: 400 });
    await catalogo.update(tenant(), { isActive: true }, saude, hospitais);

    await opps.update(tenant(), admin.email, op.id, { verticalId: varejo });
    expect(await linha(op.id)).toMatchObject({ vertical_id: varejo, subvertical_id: null });

    // Item nunca usado se exclui.
    const solto = (await catalogo.create(tenant(), { name: "Nunca usada" })).id;
    await catalogo.remove(tenant(), solto);

    const trilha = await sql<{ n: string }>`
      select count(*) n from audit_log
       where organization_id = ${org.id} and entity_table in ('verticals', 'subverticals')
    `.execute(db());
    expect(Number(trilha.rows[0]?.n)).toBeGreaterThan(3);
  });

  it("ligar: só nome igual, só quem está sem vertical", async () => {
    const igual = await createSyntheticOpportunity(org, companyId, stage, "Antiga igual");
    const parecida = await createSyntheticOpportunity(org, companyId, stage, "Antiga parecida");
    for (const [id, texto] of [
      [igual, " saude "],
      [parecida, "Saúde pública"],
    ] as const) {
      await db()
        .updateTable("opportunities")
        .set({ vertical: texto })
        .where("id", "=", id)
        .execute();
    }
    expect(await catalogo.ligar(tenant())).toEqual({ linked: 1 });
    expect((await linha(igual)).vertical_id).toBe(saude);
    expect((await linha(parecida)).vertical_id).toBeNull();
    expect(await catalogo.pendentes(tenant())).toEqual([
      { text: "Saúde pública", count: 1, matches: false },
    ]);
    // Escolha manual de uma linha: liga o texto ao item e a contagem de uso acompanha.
    expect(await catalogo.ligarTexto(tenant(), "saude publica", saude)).toEqual({ linked: 1 });
    expect((await linha(parecida)).vertical_id).toBe(saude);
    expect((await catalogo.uso(tenant()))[saude]).toBeGreaterThanOrEqual(2);
  });

  it("envio: obrigatória só aqui; texto igual serve e grava; ids só com CMPCP que aceitou a lista", async () => {
    const op = await novaOpp("Envio");
    await expect(enviar(op.id)).rejects.toMatchObject({ response: { code: "VERTICAL_REQUIRED" } });
    await expect(enviar(op.id, { vertical: "Agro" })).rejects.toMatchObject({
      response: { code: "VERTICAL_REQUIRED" },
    });

    const antigo = await enviar(op.id, { vertical: "saude" });
    expect(antigo.vertical).toBe("Saúde");
    expect(antigo).not.toHaveProperty("vertical_id");
    expect((await linha(op.id)).vertical_id).toBe(saude);

    await db()
      .updateTable("vertical_catalog_state")
      .set({ peer_supports: true })
      .where("organization_id", "=", org.id)
      .execute();
    const novo = await enviar(op.id, { subvertical_id: hospitais });
    expect(novo).toMatchObject({
      vertical: "Saúde",
      vertical_id: saude,
      subvertical: "Hospitais",
      subvertical_id: hospitais,
    });
    expect((await linha(op.id)).subvertical_id).toBe(hospitais);
  });

  it("projeto nascido no CMPCP: liga por id ou nome; sem igual guarda o texto e não recusa", async () => {
    const criar = async (n: number, extra: Record<string, unknown>) => {
      const r = await inbound.criarOportunidade(par, org.id, `idem-vertical-000${n}`, {
        crm_company_id: companyId,
        name: `Do CMPCP ${n}`,
        presales_project_id: `prj-${n}`,
        ...extra,
      });
      expect(r.status).toBe(201);
      return db()
        .selectFrom("opportunities")
        .select(["vertical", "vertical_id", "subvertical_id"])
        .where("name", "=", `Do CMPCP ${n}`)
        .executeTakeFirstOrThrow();
    };
    expect(await criar(1, { vertical_id: saude, subvertical: "HOSPITAIS" })).toMatchObject({
      vertical_id: saude,
      subvertical_id: hospitais,
    });
    expect(await criar(2, { vertical: "Mineração", subvertical_id: hospitais })).toMatchObject({
      vertical: "Mineração",
      vertical_id: null,
      subvertical_id: null,
    });
  });

  it("IA: aceitar liga o item pelo nome, desfazer restaura, nome fora do cadastro pede a lista", async () => {
    const op = await novaOpp("IA", { verticalId: varejo });
    const sugerir = async (value: string) =>
      (
        await db()
          .insertInto("opportunity_enrichment_suggestions")
          .values({
            organization_id: org.id,
            opportunity_id: op.id,
            field: "vertical",
            value,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;

    const fora = await sugerir("Aeroespacial");
    await expect(
      sugestoes.decide(tenant(), admin.email, op.id, fora, "aceito"),
    ).rejects.toMatchObject({ status: 409 });
    const lista = await sugestoes.list(tenant(), admin.email, op.id);
    expect(lista.suggestions[0]).toMatchObject({ inCatalog: false, currentValue: "Varejo" });

    const boa = await sugerir("SAUDE");
    await sugestoes.decide(tenant(), admin.email, op.id, boa, "aceito");
    expect((await linha(op.id)).vertical_id).toBe(saude);
    await sugestoes.desfazer(tenant(), admin.email, op.id, boa);
    expect((await linha(op.id)).vertical_id).toBe(varejo);
  });

  it("relatório: a soma por vertical bate com o total, com 'Sem vertical' explícito", async () => {
    await db()
      .updateTable("opportunities")
      .set({ value: "100" })
      .where("organization_id", "=", org.id)
      .execute();
    const r = await analytics.pipelineOverview(tenant(), admin.email);
    const soma = (s: { value: number }[]) => s.reduce((t, x) => t + x.value, 0);
    expect(r.distributionByVertical.map((s) => s.label)).toEqual(
      expect.arrayContaining(["Saúde", "Varejo", "Sem vertical"]),
    );
    expect(soma(r.distributionByVertical)).toBe(soma(r.distributionByStage));
    expect(soma(r.distributionBySubvertical)).toBe(soma(r.distributionByStage));
  });

  it("envio da lista: inteira e com versão; CMPCP antigo não é erro; versão maior lá é alcançada", async () => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    process.env.PRESALES_BASE_URL = "https://cmpcp.teste.invalid";
    await aplicarChaveDaLicenca(getAppDb(), { pair_key: "fleet_pair_TESTE_vertical_aaaaaaaaaaaa" });
    const enviados: { url: string; corpo: { catalog_version: number; verticals: unknown[] } }[] =
      [];
    const respostas: [number, unknown][] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      enviados.push({ url, corpo: JSON.parse(init.body) });
      const [status, corpo] = respostas.shift() ?? [200, { applied: true }];
      return new Response(JSON.stringify(corpo), { status });
    });
    const estado = () =>
      db()
        .selectFrom("vertical_catalog_state")
        .select(["version", "synced_version", "peer_supports", "last_error"])
        .where("organization_id", "=", org.id)
        .executeTakeFirstOrThrow();
    try {
      respostas.push([404, {}]);
      expect(await sincronizarCatalogoDeVerticais(getAppDb(), org.id)).toBe("sem_suporte");
      expect(await estado()).toMatchObject({ peer_supports: false, last_error: null });

      expect(await sincronizarCatalogoDeVerticais(getAppDb(), org.id)).toBe("sincronizado");
      const versao = Number((await estado()).version);
      expect(enviados.at(-1)?.url).toBe(
        "https://cmpcp.teste.invalid/api/external/crm/v1/vertical-catalog",
      );
      expect(enviados.at(-1)?.corpo.catalog_version).toBe(versao);
      expect(enviados.at(-1)?.corpo.verticals).toHaveLength(2);
      expect(await estado()).toMatchObject({ peer_supports: true });

      respostas.push([409, { error: "stale_catalog_version", current_version: versao + 5 }]);
      expect(await sincronizarCatalogoDeVerticais(getAppDb(), org.id)).toBe("sincronizado");
      expect(enviados.at(-1)?.corpo.catalog_version).toBe(versao + 6);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.PRESALES_BASE_URL;
      await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    }
  });
});
