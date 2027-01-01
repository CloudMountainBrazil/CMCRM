import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { ValueTrailModule } from "../../src/modules/value-trail/value-trail.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountThreshold,
  setOrgTopTierCeiling,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — as duas decisões desta fase que
 * só ficam provadas com banco real e a API de pé.
 *
 * **D24 — a alçada do CRM não reabre o que o Pre-Sales aprovou.** Esta é a asserção que precisa dos
 * DOIS lados: que a proposta vinda de fora não passa pela alçada daqui, E que o teto daqui continua
 * valendo inteiro para a proposta nascida aqui. Afirmar só o primeiro passaria igual se a alçada
 * tivesse sido removida do produto — "não reabre" e "deixou de existir" se parecem muito quando
 * ninguém mede o segundo.
 *
 * **D21 — o valor entra pela trilha.** A edição da oportunidade é o único caminho pelo qual um
 * humano muda valor no CRM, e é ele que produz a ESTIMATIVA contra a qual o KPI compara. Um teste
 * que só olhasse a trilha vinda do Pre-Sales acharia que ela funciona e o KPI nasceria sem par
 * nenhum.
 */
function overrideAuthAs(user: SyntheticUser, org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
}

describe("cdc16 F4: a alçada que não reabre (D24) e a trilha de valor (D21)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("cdc16-f4");
    admin = await createSyntheticUser(org, "admin@cdc16f4.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa CDC16 F4");
    await setOrgDiscountThreshold(org, 10);
    await setOrgTopTierCeiling(org, 50);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ApprovalsModule,
        OpportunitiesModule,
        ValueTrailModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(admin, org))
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  /** Marca uma proposta como vinda do Pre-Sales, com a proveniência que a acompanha. */
  async function marcarComoDoPresales(proposalId: string, opportunityId: string) {
    const db = getMigratorDb();
    const demanda = await db
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: `dem-f4-${proposalId.slice(0, 8)}`,
        sequence: 1,
        idempotency_key: `idem-f4-${proposalId.slice(0, 8)}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow();

    await db
      .updateTable("proposals")
      .set({ origin: "presales" })
      .where("id", "=", proposalId)
      .execute();

    await db
      .insertInto("presales_proposal_provenance")
      .values({
        organization_id: org.id,
        proposal_id: proposalId,
        demand_id: demanda.id,
        presales_proposal_id: "prop_externa_1",
        presales_version: 1,
        presales_status: "approved",
        approved_by_name: "Ana do CMPCP",
        approved_at: new Date().toISOString(),
        approval_max_discount_percent: "35",
      } as never)
      .execute();
    return demanda.id;
  }

  it("o teto do CRM CONTINUA valendo para proposta nascida no CRM (a metade que prova que a alçada existe)", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Alçada viva");
    // 40% está acima do limite de auto-aprovação (10%) e abaixo do teto (50%): tem de virar fila
    // de aprovação real, e NÃO ir direto para 'enviada'.
    const proposta = await createSyntheticProposal(org, opportunityId, [
      { description: "Item com desconto alto", unitPrice: 1000, quantity: 1, discountPercent: 40 },
    ]);

    const resposta = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .send({ proposalId: proposta.id });

    expect(resposta.status).toBe(201);
    expect(resposta.body.requiresApproval).toBe(true);

    const linha = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status", "origin"])
      .where("id", "=", proposta.id)
      .executeTakeFirstOrThrow();
    expect(linha.origin).toBe("crm");
    expect(linha.status).toBe("aguardando_aprovacao");
  });

  it("proposta do Pre-Sales NÃO passa pela alçada do CRM — e o erro diz por quê (D24)", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Alçada fechada");
    const proposta = await createSyntheticProposal(org, opportunityId, [
      { description: "Item aprovado lá", unitPrice: 1000, quantity: 1, discountPercent: 40 },
    ]);
    await marcarComoDoPresales(proposta.id, opportunityId);

    const resposta = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .send({ proposalId: proposta.id });

    expect(resposta.status).toBe(400);
    expect(String(resposta.body.message)).toContain("CMPCP");
    expect(String(resposta.body.message)).toContain("já aconteceu lá");

    // E o estado dela NÃO mudou: recusar tem de ser inerte, não meio-caminho.
    const linha = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposta.id)
      .executeTakeFirstOrThrow();
    expect(linha.status).toBe("rascunho");
  });

  it("mudar o valor da oportunidade grava a trilha com origem `vendedor` (D21)", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Trilha viva");

    const patch = await request(app.getHttpServer())
      .patch(`/opportunities/${opportunityId}`)
      .send({ value: 250000 });
    expect(patch.status).toBe(200);

    const trilha = await request(app.getHttpServer()).get(
      `/value-trail/opportunities/${opportunityId}`,
    );
    expect(trilha.status).toBe(200);
    // UMA linha: a da edição. O helper insere a oportunidade direto na tabela, sem passar por
    // `OpportunitiesService.create` — então a linha de criação (que o caminho real grava) não
    // existe aqui, e `previousValue` é o valor com que o helper a fez nascer.
    expect(trilha.body).toHaveLength(1);
    const ultima = trilha.body[0];
    expect(ultima.source).toBe("vendedor");
    expect(ultima.newValue).toBe(250000);
    expect(ultima.previousValue).toBe(10000);
    // A etapa do INSTANTE, guardada por nome: é ela que sustenta o KPI por etapa.
    expect(ultima.stageName).toBeTruthy();
    expect(ultima.changedByName).toBeTruthy();

    // E o valor foi de fato aplicado — trilha sem aplicação seria medição de algo que não aconteceu.
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["value"])
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(Number(opp.value)).toBe(250000);
  });

  it("salvar o MESMO valor não gera linha nova — a trilha registra mudança, não salvamento", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Sem mudança");
    await request(app.getHttpServer())
      .patch(`/opportunities/${opportunityId}`)
      .send({ value: 77000 });
    const antes = await request(app.getHttpServer()).get(
      `/value-trail/opportunities/${opportunityId}`,
    );
    await request(app.getHttpServer())
      .patch(`/opportunities/${opportunityId}`)
      .send({ value: 77000 });
    const depois = await request(app.getHttpServer()).get(
      `/value-trail/opportunities/${opportunityId}`,
    );
    expect(depois.body).toHaveLength(antes.body.length);
  });

  it("o KPI casa a estimativa do vendedor com a correção que veio da proposta", async () => {
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "KPI real");
    await request(app.getHttpServer())
      .patch(`/opportunities/${opportunityId}`)
      .send({ value: 200000 });

    // A correção, como o caminho do Pre-Sales a grava: origem `proposal`, direto na trilha.
    await getMigratorDb()
      .insertInto("opportunity_value_trail")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        previous_value: "200000",
        new_value: "260000",
        currency: "BRL",
        source: "proposal",
        stage_id: stage.stageId,
        stage_name: "Etapa da correção",
        changed_by_name: "Ana do CMPCP",
      } as never)
      .execute();

    const kpi = await request(app.getHttpServer()).get("/value-trail/kpi?days=30");
    expect(kpi.status).toBe(200);
    expect(kpi.body.paresMedidos).toBeGreaterThanOrEqual(1);

    // O par é atribuído a QUEM ESTIMOU, e não a quem corrigiu.
    const doVendedor = kpi.body.porVendedor.find(
      (l: { rotulo: string }) => l.rotulo === admin.email || l.rotulo?.includes("@"),
    );
    expect(doVendedor).toBeTruthy();
    expect(doVendedor.estimado).toBeGreaterThanOrEqual(200000);
    // +30%: a conta veio acima do que se estimava.
    expect(doVendedor.desvioPercentual).toBeGreaterThan(0);
  });
});
