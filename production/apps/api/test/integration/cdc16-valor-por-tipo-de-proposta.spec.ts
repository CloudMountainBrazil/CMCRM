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
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Alerta do dono, 24/09/2026: "Lembre-se da questão que a oportunidade pode ter vários tipos de
 * proposta" — do PreSales pode vir a comercial e a técnica separadas, ou uma técnico-comercial.
 *
 * Medido antes deste conserto: `VALOR_VALE` (F4, D21) olhava só o STATUS da proposta, e
 * `proposal_type` era gravado na proveniência sem participar da decisão. Uma proposta TÉCNICA
 * (sem preço, `total_value = 0.00` no caso real que chegou ao CRM) sobrescrevia o valor da
 * oportunidade se chegasse depois de uma comercial com preço real — quem mandava era a ORDEM DE
 * CHEGADA, não o conteúdo.
 *
 * A porta de máquina (pair-key + multipart de documento) não entra aqui: `registrarProposta` é
 * chamado direto no serviço, do módulo real, do mesmo jeito que `opportunity-messaging.spec.ts`
 * chama o que não tem rota HTTP simples de subir via Supertest — a decisão de valor por tipo vive
 * inteira dentro do serviço, e a chave do par (`VerifiedPair`) não é usada por ele (`_par`).
 */
function novoParVazio(): VerifiedPair {
  return {} as VerifiedPair;
}

describe("cdc16 F4 — o tipo da proposta decide O QUE o valor diz (alerta do dono 24/09)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;

  beforeAll(async () => {
    org = await createSyntheticOrg("cdc16-valor-por-tipo");
    admin = await createSyntheticUser(org, "admin@valor-por-tipo.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa CDC16 Valor por Tipo");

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

  /** Uma demanda nova por teste, pelo mesmo caminho que `resolverDemanda` espera encontrar. */
  async function criarDemanda(opportunityId: string, ref: string): Promise<void> {
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
  }

  async function valorDaOportunidade(opportunityId: string): Promise<number> {
    const linha = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["value"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    return Number(linha.value);
  }

  it("proposta COMERCIAL só move o valor quando liberada; a aprovação interna não (R2-07)", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Comercial move");
    const ref = "dem-comercial-move";
    await criarDemanda(opportunityId, ref);

    const valorInicial = await valorDaOportunidade(opportunityId);
    const aprovada = await service.registrarProposta(
      novoParVazio(),
      ref,
      "idem-key-comercial-aprovada",
      {
        presales_proposal_id: "prop_comercial_move",
        version: 1,
        status: "approved",
        proposal_type: "commercial",
        total_value: 500000,
        currency: "BRL",
        items: [],
      },
    );
    expect(aprovada.status).toBe(201);
    expect((aprovada.corpo as Record<string, unknown>).value_trail_entry_id).toBeUndefined();
    expect(await valorDaOportunidade(opportunityId)).toBe(valorInicial);

    const resposta = await service.registrarProposta(
      novoParVazio(),
      ref,
      "idem-key-comercial-move",
      {
        presales_proposal_id: "prop_comercial_move",
        version: 1,
        status: "sent",
        proposal_type: "commercial",
        total_value: 500000,
        currency: "BRL",
        items: [],
      },
    );

    expect(resposta.status).toBe(201);
    expect((resposta.corpo as Record<string, unknown>).value_trail_entry_id).toBeTruthy();
    expect(await valorDaOportunidade(opportunityId)).toBe(500000);
  });

  it("proposta TÉCNICA liberada NÃO move o valor da oportunidade", async () => {
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Técnica não move",
    );
    const ref = "dem-tecnica-nao-move";
    await criarDemanda(opportunityId, ref);
    const valorInicial = await valorDaOportunidade(opportunityId);

    const resposta = await service.registrarProposta(
      novoParVazio(),
      ref,
      "idem-key-tecnica-nao-move",
      {
        presales_proposal_id: "prop_tecnica_nao_move",
        version: 1,
        status: "sent",
        proposal_type: "technical",
        total_value: 0,
        currency: "BRL",
        items: [],
      },
    );

    expect(resposta.status).toBe(201);
    // Ausente, e não zero: é o mesmo contrato que já diz "presente só quando o valor mudou".
    expect((resposta.corpo as Record<string, unknown>).value_trail_entry_id).toBeUndefined();
    expect(await valorDaOportunidade(opportunityId)).toBe(valorInicial);
  });

  it("sequência comercial → técnica MANTÉM o valor da comercial (o caso real do dono)", async () => {
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Sequência mantém",
    );
    const ref = "dem-sequencia-mantem";
    await criarDemanda(opportunityId, ref);

    const comercial = await service.registrarProposta(
      novoParVazio(),
      ref,
      "idem-key-seq-comercial",
      {
        presales_proposal_id: "prop_seq_comercial",
        version: 1,
        status: "sent",
        proposal_type: "commercial",
        total_value: 750000,
        currency: "BRL",
        items: [],
      },
    );
    expect(comercial.status).toBe(201);
    expect(await valorDaOportunidade(opportunityId)).toBe(750000);

    // Documento SEPARADO (outro `presales_proposal_id`) — é o fluxo real: técnica e comercial são
    // duas propostas distintas da mesma demanda, não duas versões da mesma.
    const tecnica = await service.registrarProposta(novoParVazio(), ref, "idem-key-seq-tecnica", {
      presales_proposal_id: "prop_seq_tecnica",
      version: 1,
      status: "sent",
      proposal_type: "technical",
      total_value: 0,
      currency: "BRL",
      items: [],
    });
    expect(tecnica.status).toBe(201);
    expect((tecnica.corpo as Record<string, unknown>).value_trail_entry_id).toBeUndefined();
    // O valor que ficou é o da COMERCIAL, não zero: quem manda é o conteúdo, não a ordem de chegada.
    expect(await valorDaOportunidade(opportunityId)).toBe(750000);
  });
});
