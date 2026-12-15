import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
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
  type SyntheticUser,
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
  let outra: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;
  let presales: PresalesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("u-int-06-titulo-demanda");
    outra = await createSyntheticOrg("u-int-06-outra");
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
        PresalesModule,
      ],
    }).compile();
    service = moduleRef.get(PresalesInboundService);
    presales = moduleRef.get(PresalesService, { strict: false });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(outra.id);
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("usa pedido.name como sheet.title quando o PreSales não manda ficha nenhuma", async () => {
    // Origin explicito aqui so para nao misturar com o teste de default de origin abaixo --
    // este teste prova o fallback de sheet.title, o outro prova origin=presales.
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

  /**
   * f2-cmcrm2-g (QA F2, 09/11/2026): ACHADO NOVO devolvido em f2-cmcrm2-f -- o default de
   * `origin` deste contrato e "presales" (`validarCriacaoDeOportunidade`), mas a lista fechada
   * da migration 0103 (U-CRMA-14) nunca incluiu esse valor, e `criarOportunidade` grava
   * `pedido.origin` direto por Kysely, fora do `CreateOpportunityDto`. Uma chamada real sem
   * `origin` explicito (o caso comum) quebrava o insert com violacao de `opportunities_origin_ck`.
   * Corrigido na propria 0103 (ainda nao aplicada em banco nenhum fora deste teste) + em
   * `OPPORTUNITY_ORIGINS` (app e web). Este teste prova o caminho real: SEM `origin` no corpo,
   * a oportunidade nasce com `origin: "presales"`, sem violar o CHECK.
   */
  it("grava origin=presales quando o PreSales nao manda origin explicito", async () => {
    const resposta = await service.criarOportunidade(
      novoParVazio(),
      org.id,
      "idem-u-int-06-criar-0002",
      {
        crm_company_id: companyId,
        name: "PROJ-00124 Origem default",
        presales_project_id: "p-u-int-06-origin",
      },
    );

    expect(resposta.status).toBe(201);
    const corpo = resposta.corpo as { crm_opportunity_id: string };
    expect(corpo.crm_opportunity_id).toBeTruthy();

    const oportunidade = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["origin"])
      .where("id", "=", corpo.crm_opportunity_id)
      .executeTakeFirstOrThrow();

    expect(oportunidade.origin).toBe("presales");
  });

  /**
   * QA F4 (11/11/2026, INT-014): a aba PreSales mostrava "Por —" na demanda espelho. O PreSales
   * manda `created_by: {name, presales_user_id}`; `criarOportunidade` o guarda no envelope, mas
   * `sent_by_user_id` fica nulo (D34) e a tela lia só `users.name`. `listarDemandas` agora cai
   * no nome do envelope.
   */
  it("mostra created_by.name como quem enviou na demanda espelho", async () => {
    const resposta = await service.criarOportunidade(
      novoParVazio(),
      org.id,
      "idem-u-int-06-criar-0003",
      {
        crm_company_id: companyId,
        name: "PROJ-00125 Quem enviou",
        presales_project_id: "p-u-int-06-por",
        created_by: { name: "Maria Presales", presales_user_id: "ps-user-77" },
      } as never,
    );
    expect(resposta.status).toBe(201);
    const corpo = resposta.corpo as { crm_opportunity_id: string };

    const demandas = await presales.listarDemandas(
      { organizationId: org.id },
      corpo.crm_opportunity_id,
    );
    expect(demandas).toHaveLength(1);
    expect(demandas[0]?.sentByName).toBe("Maria Presales");
  });

  /**
   * F1-CRM-B (CMIAM F1, 18/11/2026): `created_by.crm_user_id` ia sem validação para
   * `opportunities.presales_user_id` (uuid, FK users). Id inexistente ou fora do formato dava
   * 500 (a oportunidade não nascia e o PreSales repetia para sempre); id de outra organização
   * era gravado em silêncio (a FK ignora RLS). Regra igual à da tela: UUID de usuário EXISTENTE
   * na MESMA organização, sem exigir status ativo; senão grava nulo, cria a oportunidade e a
   * demanda espelho, responde 201 e faz warn sem o valor.
   */
  describe("created_by.crm_user_id (presales_user_id)", () => {
    const MOTIVO = "crm_user_id_sem_conta_local";
    let seq = 0;

    async function criarComCrmUserId(crmUserId: string) {
      seq += 1;
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      try {
        const resposta = await service.criarOportunidade(
          novoParVazio(),
          org.id,
          `idem-f1-crm-b-${seq}`,
          {
            crm_company_id: companyId,
            name: `PROJ-F1B-${seq} crm_user_id`,
            presales_project_id: `p-f1-crm-b-${seq}`,
            created_by: { name: "Maria Presales", crm_user_id: crmUserId },
          } as never,
        );
        expect(resposta.status).toBe(201);
        const corpo = resposta.corpo as { crm_opportunity_id: string };
        expect(corpo.crm_opportunity_id).toBeDefined();
        const linha = await getMigratorDb()
          .selectFrom("opportunities")
          .select(["presales_user_id"])
          .where("id", "=", corpo.crm_opportunity_id)
          .executeTakeFirstOrThrow();
        const demandas = await getMigratorDb()
          .selectFrom("presales_demands")
          .select(["id"])
          .where("opportunity_id", "=", corpo.crm_opportunity_id)
          .execute();
        expect(demandas).toHaveLength(1);
        return { presalesUserId: linha.presales_user_id, calls: JSON.stringify(warn.mock.calls) };
      } finally {
        warn.mockRestore();
      }
    }

    function expectIgnorado(r: { presalesUserId: string | null; calls: string }, valor: string) {
      expect(r.presalesUserId).toBeNull();
      expect(r.calls).toContain(MOTIVO);
      expect(r.calls).not.toContain(valor);
    }

    it("grava nulo e cria a oportunidade quando crm_user_id e UUID inexistente", async () => {
      const x = randomUUID();
      expectIgnorado(await criarComCrmUserId(x), x);
    });

    it("grava nulo e cria a oportunidade quando crm_user_id nao e UUID", async () => {
      const x = "u-9";
      expectIgnorado(await criarComCrmUserId(x), x);
    });

    it("grava nulo e cria a oportunidade quando crm_user_id e usuario de OUTRA organizacao", async () => {
      const alheio: SyntheticUser = await createSyntheticUser(outra, "x@outra.test");
      expectIgnorado(await criarComCrmUserId(alheio.id), alheio.id);
    });

    it("grava presales_user_id quando crm_user_id e usuario da organizacao, mesmo inativo", async () => {
      const inativo = await createSyntheticUser(org, "inativo@u-int-06.test");
      await getMigratorDb()
        .updateTable("users")
        .set({ status: "inativo" })
        .where("id", "=", inativo.id)
        .execute();
      const r = await criarComCrmUserId(inativo.id);
      expect(r.presalesUserId).toBe(inativo.id);
      expect(r.calls).not.toContain(MOTIVO);
    });
  });
});
