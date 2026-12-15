import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunityEnrichmentSuggestionsService } from "../../src/modules/opportunities/opportunity-enrichment-suggestions.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  getMigratorDb,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Fase 2 do roadmap, tarefa C2 — revisão e aplicação do enriquecimento da oportunidade por
 * edital. Análise de regra de negócio completa em `/tmp/obra-f2/C2-analise.md`.
 *
 * As sugestões são inseridas direto via `cmcrm_migrator` (bypass dos dois caminhos reais de
 * inserção — `proposeOpportunityEnrichmentActivity`/`proposeIrregularRegistrationRisk`, já
 * cobertos por `cnpj-enrichment-full-mapping.spec.ts` para o supersede do caminho CNPJ): esta
 * suíte testa a DECISÃO, não a inserção.
 */
describe("OpportunityEnrichmentSuggestionsService — decisão (Fase 2, tarefa C2)", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let admin: SyntheticUser;
  let semPermissao: SyntheticUser;
  let service: OpportunityEnrichmentSuggestionsService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("enrichment-review");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa C2 (teste)", {});
    admin = await createSyntheticUser(org, "admin-c2@teste.cmcrm", "org_admin");
    semPermissao = await createSyntheticUser(org, "sem-permissao-c2@teste.cmcrm", "member");
    await assignProfileBySlug(org, semPermissao.id, "visualizador");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunityEnrichmentSuggestionsService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function criarOportunidade(nome: string): Promise<string> {
    return createSyntheticOpportunity(org, companyId, stage, nome);
  }

  async function inserirSugestao(
    opportunityId: string,
    field: string,
    value: string,
    status: "sugerido" | "aceito" | "rejeitado" | "superada" = "sugerido",
  ): Promise<string> {
    const row = await getMigratorDb()
      .insertInto("opportunity_enrichment_suggestions")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        document_id: null,
        field,
        value,
        status,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  }

  it("list(): sem sugestão nenhuma devolve lista vazia, nunca erro", async () => {
    const opportunityId = await criarOportunidade("Sem sugestão");
    const resposta = await service.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(resposta.suggestions).toEqual([]);
    expect(resposta.canDecide).toBe(true);
  });

  it("list(): canDecide reflete a capacidade real do usuário logado (decisão C2-2)", async () => {
    const opportunityId = await criarOportunidade("Capacidade");
    // CRM-B: o visualizador só enxerga o que é dele — a oportunidade é dele para a leitura abrir.
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: semPermissao.id })
      .where("id", "=", opportunityId)
      .execute();
    const comoAdmin = await service.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(comoAdmin.canDecide).toBe(true);
    const comoSemPermissao = await service.list(
      tenantOf(org, semPermissao),
      semPermissao.email,
      opportunityId,
    );
    expect(comoSemPermissao.canDecide).toBe(false);
  });

  it("list(): campo escalar vazio mostra 'atual' null; sugestão aparece com status 'sugerido'", async () => {
    const opportunityId = await criarOportunidade("Campo vazio");
    await inserirSugestao(opportunityId, "vertical", "Saúde");
    const resposta = await service.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(resposta.suggestions).toHaveLength(1);
    expect(resposta.suggestions[0]!.currentValue).toBeNull();
    expect(resposta.suggestions[0]!.status).toBe("sugerido");
  });

  it("decide('aceito') em campo escalar: grava o valor, guarda o anterior, marca reviewed_by/at", async () => {
    const opportunityId = await criarOportunidade("Aceitar escalar");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ vertical: "Varejo" })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(opportunityId, "vertical", "Saúde");

    const resultado = await service.decide(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      suggestionId,
      "aceito",
    );
    expect(resultado.status).toBe("aceito");
    expect(resultado.previousValue).toBe("Varejo");
    expect(resultado.reviewedByUserId).toBe(admin.id);

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["vertical"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.vertical).toBe("Saúde");
  });

  it("decide('aceito') em 'risks': ADICIONA ao array, nunca substitui (regra do dono)", async () => {
    const opportunityId = await criarOportunidade("Aceitar risco");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ risks: ["risco anotado pelo vendedor"] })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(
      opportunityId,
      "risks",
      "CNPJ com situação cadastral irregular na Receita Federal: BAIXADA",
    );

    const resultado = await service.decide(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      suggestionId,
      "aceito",
    );
    expect(resultado.status).toBe("aceito");
    // `risks` não tem escalar "anterior" — o desfazer recomputa a partir do próprio valor.
    expect(resultado.previousValue).toBeNull();

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["risks"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.risks).toEqual([
      "risco anotado pelo vendedor",
      "CNPJ com situação cadastral irregular na Receita Federal: BAIXADA",
    ]);
  });

  it("decide('rejeitado'): só muda o status da sugestão, nunca toca opportunities", async () => {
    const opportunityId = await criarOportunidade("Rejeitar");
    const suggestionId = await inserirSugestao(opportunityId, "description", "Fornecimento de X");

    const resultado = await service.decide(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      suggestionId,
      "rejeitado",
    );
    expect(resultado.status).toBe("rejeitado");

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["description"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.description).toBeNull();
  });

  it("decide() numa sugestão que já não está 'sugerido' (superada/decidida) recusa com 409, nunca aplica de novo", async () => {
    const opportunityId = await criarOportunidade("Conflito");
    const suggestionId = await inserirSugestao(opportunityId, "vertical", "Educação", "superada");

    await expect(
      service.decide(tenantOf(org, admin), admin.email, opportunityId, suggestionId, "aceito"),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("decide() numa oportunidade fora do escopo/inexistente: 404, não aplica nada", async () => {
    await expect(
      service.decide(
        tenantOf(org, admin),
        admin.email,
        "00000000-0000-0000-0000-000000000000",
        "00000000-0000-0000-0000-000000000000",
        "aceito",
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("desfazer(): reverte o campo escalar ao valor anterior e a sugestão volta a 'sugerido'", async () => {
    const opportunityId = await criarOportunidade("Desfazer escalar");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ procurement_modality: "Pregão Eletrônico" })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(
      opportunityId,
      "procurement_modality",
      "Concorrência",
    );
    await service.decide(tenantOf(org, admin), admin.email, opportunityId, suggestionId, "aceito");

    const desfeito = await service.desfazer(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      suggestionId,
    );
    expect(desfeito.status).toBe("sugerido");
    expect(desfeito.reviewedByUserId).toBeNull();
    expect(desfeito.previousValue).toBeNull();

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["procurement_modality"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.procurement_modality).toBe("Pregão Eletrônico");
  });

  it("desfazer(): em 'risks', remove exatamente o item adicionado — nunca o array inteiro", async () => {
    const opportunityId = await criarOportunidade("Desfazer risco");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ risks: ["risco anterior"] })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(opportunityId, "risks", "risco novo da sugestão");
    await service.decide(tenantOf(org, admin), admin.email, opportunityId, suggestionId, "aceito");

    await service.desfazer(tenantOf(org, admin), admin.email, opportunityId, suggestionId);

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["risks"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.risks).toEqual(["risco anterior"]);
  });

  it("desfazer() numa sugestão que não está 'aceito': recusa com 409", async () => {
    const opportunityId = await criarOportunidade("Desfazer inválido");
    const suggestionId = await inserirSugestao(opportunityId, "vertical", "Industrial");

    await expect(
      service.desfazer(tenantOf(org, admin), admin.email, opportunityId, suggestionId),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  /**
   * Achado MÉDIA da revisão de segurança (Fase 2, C2B) — `/tmp/obra-f2/C2B-analise.md`.
   * Cenário real: aceita sugestão de `description`, um humano edita o campo pela tela normal
   * depois disso, e só então alguém clica "desfazer" na sugestão antiga. Sem a guarda, o
   * desfazer sobrescreveria a edição humana em silêncio com `previous_value` (o valor de ANTES
   * da aprovação, já nem o mais recente).
   */
  it("desfazer() em campo escalar editado por humano depois da aprovação: recusa com 409 e preserva a edição", async () => {
    const opportunityId = await criarOportunidade("Desfazer escalar com edição humana");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ description: "descrição original" })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(
      opportunityId,
      "description",
      "descrição sugerida pela IA",
    );
    await service.decide(tenantOf(org, admin), admin.email, opportunityId, suggestionId, "aceito");

    // Edição humana pela tela normal, depois da aprovação — não passa por `decide()`.
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ description: "descrição editada por um humano depois da aprovação" })
      .where("id", "=", opportunityId)
      .execute();

    await expect(
      service.desfazer(tenantOf(org, admin), admin.email, opportunityId, suggestionId),
    ).rejects.toBeInstanceOf(ConflictException);

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["description"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.description).toBe("descrição editada por um humano depois da aprovação");

    const sugestao = await getMigratorDb()
      .selectFrom("opportunity_enrichment_suggestions")
      .select(["status"])
      .where("id", "=", suggestionId)
      .executeTakeFirstOrThrow();
    expect(sugestao.status).toBe("aceito");
  });

  /**
   * Achado BAIXA da revisão de segurança (Fase 2, C2B) — `/tmp/obra-f2/C2B-analise.md`. Mesma
   * regra do achado MÉDIA aplicada a `risks`: se o item que a aprovação acrescentou já não
   * consta mais no array (alguém removeu depois), desfazer recusa em vez de agir sobre um
   * array que já não é mais o que a aprovação deixou.
   */
  it("desfazer() em 'risks' quando o item já foi removido depois da aprovação: recusa com 409", async () => {
    const opportunityId = await criarOportunidade("Desfazer risco já removido");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ risks: ["risco anterior"] })
      .where("id", "=", opportunityId)
      .execute();
    const suggestionId = await inserirSugestao(opportunityId, "risks", "risco novo da sugestão");
    await service.decide(tenantOf(org, admin), admin.email, opportunityId, suggestionId, "aceito");

    // Alguém remove o risco pela tela normal, depois da aprovação — não passa por `desfazer()`.
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ risks: ["risco anterior"] })
      .where("id", "=", opportunityId)
      .execute();

    await expect(
      service.desfazer(tenantOf(org, admin), admin.email, opportunityId, suggestionId),
    ).rejects.toBeInstanceOf(ConflictException);

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["risks"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(oportunidade.risks).toEqual(["risco anterior"]);
  });
});
