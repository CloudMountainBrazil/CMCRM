import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { EnrichmentModule } from "../../src/modules/enrichment/enrichment.module.js";
import { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
} from "../helpers/test-db.js";

/**
 * Ordem do dono, 23/09/2026: "o brasilAPI já está integrado mas mesmo assim não veio os dados
 * dos sócios [...] claramente o trabalho foi feito pela metade" + "além do enriquecimento da
 * empresa, o enriquecimento da oportunidade também".
 *
 * O defeito medido era exato: o cliente de enriquecimento sempre extraiu `qsa` corretamente,
 * `CompanyEnrichmentCard.tsx` sempre soube renderizar "Quadro societário", e
 * `fieldsFromBrasilApi()` nunca empurrava `partners` — a única das ~30 chamadas de `push` que
 * faltava. Esta suíte usa uma consulta REAL (CNPJ 47.960.950/0001-21, Magazine Luiza — o mesmo
 * CNPJ público já usado como fixture no doc 14) para provar o caso que falhava de ponta a
 * ponta: banco real, execução real, sem mock da fonte externa.
 *
 * TAREFA X2 (Fase 2, 29/10/2026): a consulta deixou de ir direto a `brasilapi.com.br` e passou
 * a ir pelo data-proxy do CMSaaS (ordem do dono, 23/09/2026: "o produto instalado nunca fala
 * com fornecedor externo") — exige rede real até o CMSaaS dev (Tailscale) para rodar, mesma
 * exigência de "sem mock da fonte externa" de antes, só que a fonte agora é interna à casa.
 * Medido ao vivo contra o proxy (`/tmp/obra-f2/X2-campos.md`): para este CNPJ o provider real
 * respondendo hoje é `opencnpj`, que não devolve `legalNatureCode`/`companySizeCode`/
 * `municipalityIbgeCode`/`taxRegime` — por isso a lista `otherKeys` abaixo só cobra os campos
 * que o proxy efetivamente entrega hoje; cobrar um campo ausente seria o teste inventar dado.
 */
describe("enriquecimento de CNPJ real — mapeamento integral + oportunidade (23/09/2026)", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let service: EnrichmentService;
  let app: NestFastifyApplication;

  const REAL_CNPJ = "47960950000121";

  beforeAll(async () => {
    org = await createSyntheticOrg("cnpj-full-mapping");
    stage = await createSyntheticPipelineStage(org);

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
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("consulta real (data-proxy do CMSaaS) grava 'partners' em company_enrichment_fields — o caso que falhava", async () => {
    const companyId = await createSyntheticCompany(org, "Magazine Luiza (teste real)", {
      taxId: REAL_CNPJ,
    });

    const run = await service.enrichCompany(tenantOf(org), companyId, { trigger: "manual" });
    expect(["concluido", "parcial"]).toContain(run.status);

    const db = getMigratorDb();
    const partnersRow = await db
      .selectFrom("company_enrichment_fields")
      .selectAll()
      .where("company_id", "=", companyId)
      .where("field_key", "=", "partners")
      .executeTakeFirst();

    // O ACHADO: antes desta fase esta linha não existia — `field_key = 'partners'` nunca era
    // gravado, apesar de `qsa` chegar preenchido da fonte cadastral gratuita.
    expect(partnersRow).toBeDefined();
    expect(partnersRow!.source).toBe("brasilapi");
    const partners = partnersRow!.value as { name: string; document: string | null }[];
    expect(Array.isArray(partners)).toBe(true);
    expect(partners.length).toBeGreaterThan(0);
    expect(partners[0]!.name).toBeTruthy();

    // Mapeamento integral (parte 1 da ordem): campos que a fonte cadastral gratuita devolve e
    // precisam ser gravados. TAREFA X2: `taxRegime`/`legalNatureCode`/`companySizeCode`/
    // `municipalityIbgeCode` saíram desta lista porque o provider real que responde hoje
    // (`opencnpj`, via data-proxy) não devolve esses campos (ver X2-campos.md) — cobrá-los
    // aqui seria o teste exigir um dado que a fonte atual honestamente não tem.
    const otherKeys = ["shareCapital", "openedOn", "branchType"];
    for (const key of otherKeys) {
      const row = await db
        .selectFrom("company_enrichment_fields")
        .select(["field_key"])
        .where("company_id", "=", companyId)
        .where("field_key", "=", key)
        .executeTakeFirst();
      expect(row, `campo esperado ausente: ${key}`).toBeDefined();
    }

    // Sócios pessoa física viram CANDIDATOS a stakeholder (`company_people.link_type = 'socio'`)
    // — nunca confirmados sozinhos, ver `StakeholdersService.confirm` (migration 0079). É esta
    // fila que alimenta `opportunity_stakeholders` quando um vendedor confirma um candidato.
    const socioLinks = await db
      .selectFrom("company_people")
      .innerJoin("people", "people.id", "company_people.person_id")
      .select(["people.name"])
      .where("company_people.company_id", "=", companyId)
      .where("company_people.link_type", "=", "socio")
      .execute();
    expect(socioLinks.length).toBeGreaterThan(0);
  }, 20000);

  it("sugestão de risco por CNPJ irregular não sobrescreve campo humano nem toca stage_id/value", async () => {
    const companyId = await createSyntheticCompany(org, "Empresa irregular (teste)", {
      taxId: REAL_CNPJ,
    });
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Oportunidade com risco cadastral",
    );

    const db = getMigratorDb();
    const before = await db
      .selectFrom("opportunities")
      .select(["stage_id", "value", "risks"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    // Campo preenchido por humano ANTES do enriquecimento rodar — é este valor que não pode
    // ser sobrescrito.
    await db
      .updateTable("opportunities")
      .set({ risks: ["risco anotado pelo vendedor"] })
      .where("id", "=", opportunityId)
      .execute();

    // Situação cadastral marcada manualmente como irregular — mesmo mecanismo de "campo editado
    // à mão" que protege qualquer outro campo enriquecido (regra 1 de `EnrichmentService`).
    // Depois desta chamada, a fonte cadastral gratuita (que devolve "Ativa" para este CNPJ, via
    // data-proxy) NÃO pode sobrescrevê-la.
    await service.setManualField(tenantOf(org), companyId, "registrationStatus", "BAIXADA");

    const run = await service.enrichCompany(tenantOf(org), companyId, { trigger: "manual" });
    expect(["concluido", "parcial"]).toContain(run.status);

    const suggestion = await db
      .selectFrom("opportunity_enrichment_suggestions")
      .selectAll()
      .where("opportunity_id", "=", opportunityId)
      .where("field", "=", "risks")
      .executeTakeFirst();
    expect(suggestion).toBeDefined();
    expect(suggestion!.source).toBe("cnpj");
    expect(suggestion!.status).toBe("sugerido");

    const after = await db
      .selectFrom("opportunities")
      .select(["stage_id", "value", "risks"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();

    // O campo humano continua exatamente como o vendedor deixou — a sugestão fica ao lado, em
    // outra tabela, esperando revisão.
    expect(after.risks).toEqual(["risco anotado pelo vendedor"]);
    // A regra que não é negociável: enriquecimento escreve dado, funil move por evento.
    expect(after.stage_id).toBe(before.stage_id);
    expect(String(after.value)).toBe(String(before.value));
  }, 20000);

  /**
   * Fase 2 do roadmap, tarefa C2, decisão do dono C2-4: sugestão `'sugerido'` nova do MESMO
   * campo supera a anterior (status `'superada'`) — achado do mapa funcional da Fase 1: antes
   * desta fase, uma situação cadastral que mudasse de texto inseria uma segunda linha e
   * deixava a antiga `'sugerido'` para sempre, as duas vivas ao mesmo tempo.
   */
  it("sugestão de risco por CNPJ: valor que muda supera a anterior; valor igual não duplica nem supera", async () => {
    const companyId = await createSyntheticCompany(org, "Empresa irregular que piora (teste)", {
      taxId: REAL_CNPJ,
    });
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Oportunidade com risco cadastral mutável",
    );
    const db = getMigratorDb();

    await service.setManualField(tenantOf(org), companyId, "registrationStatus", "BAIXADA");
    await service.enrichCompany(tenantOf(org), companyId, { trigger: "manual" });

    const primeira = await db
      .selectFrom("opportunity_enrichment_suggestions")
      .selectAll()
      .where("opportunity_id", "=", opportunityId)
      .where("field", "=", "risks")
      .where("status", "=", "sugerido")
      .execute();
    expect(primeira).toHaveLength(1);

    // Mesmo valor de novo (a varredura roda de novo sem o fato mudar): nem duplica, nem supera
    // a sugestão que já está lá — sem isto, cada execução da varredura geraria uma linha
    // 'superada' nova mesmo sem nenhum fato novo da Receita.
    await service.enrichCompany(tenantOf(org), companyId, { trigger: "manual" });
    const aindaSoUma = await db
      .selectFrom("opportunity_enrichment_suggestions")
      .selectAll()
      .where("opportunity_id", "=", opportunityId)
      .where("field", "=", "risks")
      .execute();
    expect(aindaSoUma).toHaveLength(1);
    expect(aindaSoUma[0]!.status).toBe("sugerido");

    // Agora o fato muda de verdade (situação cadastral troca de texto) — a sugestão antiga,
    // nunca revisada, precisa virar 'superada', e uma nova 'sugerido' toma o lugar.
    await service.setManualField(tenantOf(org), companyId, "registrationStatus", "INAPTA");
    await service.enrichCompany(tenantOf(org), companyId, { trigger: "manual" });

    const todas = await db
      .selectFrom("opportunity_enrichment_suggestions")
      .selectAll()
      .where("opportunity_id", "=", opportunityId)
      .where("field", "=", "risks")
      .orderBy("created_at", "asc")
      .execute();
    expect(todas).toHaveLength(2);
    expect(todas[0]!.id).toBe(primeira[0]!.id);
    expect(todas[0]!.status).toBe("superada");
    expect(todas[1]!.status).toBe("sugerido");
    expect(todas[1]!.value).not.toBe(todas[0]!.value);
  }, 30000);
});
