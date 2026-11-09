import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticPipelineStage,
} from "../helpers/test-db.js";

/**
 * U-INT-06-cmcrm (QA F2, 08/11/2026, INT-014): `PresalesInboundService.criarOportunidade`
 * (caminho secundário, `POST /external/presales/v1/opportunities`) gravava a demanda espelho
 * com `sheet: JSON.stringify({})` -- ficha vazia, SEMPRE, para TODA oportunidade criada pelo
 * PreSales, mesmo quando `pedido.name` vem preenchido. A aba PreSales da oportunidade
 * (`PresalesPanel.tsx`) lê o título da demanda de `sheet.title`, não de `opportunity.name` --
 * então toda demanda nascida por aqui mostrava "(sem título)" incondicionalmente. O conserto
 * usa `pedido.name` como `sheet.title` quando a ficha nasce vazia, mesmo fallback que
 * `PresalesService.rascunharFicha` já usa (`if (!sheet.title) sheet.title =
 * oportunidade.name`).
 *
 * Mesmo padrão de `cdc16-valor-por-tipo-de-proposta.spec.ts`: chama o serviço real direto (a
 * porta de máquina não tem rota HTTP simples de subir via Supertest aqui -- `VerifiedPair` não
 * é usado por este método, só exigido na assinatura por disciplina de chamador, ver `_par`).
 */
function novoParVazio(): VerifiedPair {
  return {} as VerifiedPair;
}

describe("U-INT-06-cmcrm: demanda espelho nasce com título (fallback no nome da oportunidade)", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;

  beforeAll(async () => {
    org = await createSyntheticOrg("u-int-06-titulo-demanda");
    await createSyntheticUser(org, "admin@u-int-06.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa U-INT-06");

    // Eligibilidade de organização (`organizacoesElegiveis`) exige ao menos UMA
    // `presales_demands` prévia desta org -- semeada numa oportunidade descartável, só para
    // o par "já ter trafegado uma demanda" segundo a regra real do serviço.
    const opportunitySemente = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Semente de elegibilidade",
    );
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunitySemente,
        company_id: companyId,
        demand_ref: "semente-elegibilidade",
        sequence: 1,
        idempotency_key: "idem-semente-elegibilidade",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
    }).compile();
    service = moduleRef.get(PresalesInboundService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("usa pedido.name como sheet.title quando o PreSales não manda ficha nenhuma", async () => {
    // ACHADO NOVO (fora desta unidade, nao corrigido aqui): o default de origin deste
    // contrato e "presales" (validarCriacaoDeOportunidade), mas a lista fechada da migration
    // 0103 (U-CRMA-14, mesma trilha/branch, onda anterior) nunca incluiu "presales" --
    // criarOportunidade SEM origin explicito quebra com opportunities_origin_ck no banco real
    // tambem, nao so no teste. Contornado aqui com origin explicito para nao misturar as duas
    // causas no mesmo teste.
    const resposta = await service.criarOportunidade(
      novoParVazio(),
      org.id,
      "idem-u-int-06-criar-0001",
      {
        crm_company_id: companyId,
        name: "PROJ-00123 Expansão CRM",
        presales_project_id: "p-u-int-06",
        origin: "integracao",
      },
    );

    expect(resposta.status).toBe(201);
    const corpo = resposta.corpo as { crm_opportunity_id: string };
    expect(corpo.crm_opportunity_id).toBeTruthy();

    const demanda = await getMigratorDb()
      .selectFrom("presales_demands")
      .select(["sheet"])
      .where("opportunity_id", "=", corpo.crm_opportunity_id)
      .executeTakeFirstOrThrow();
    const sheet = demanda.sheet as unknown as { title?: string };

    expect(sheet.title).toBe("PROJ-00123 Expansão CRM");
  });
});
