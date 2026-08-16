import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingModule } from "../../src/modules/billing/billing.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Doc 18 §2 Fase 1, item 1 — `billing` (custo/faturamento de IA, dinheiro real) era um dos 4
 * módulos sem NENHUM teste de integração. Mesmo padrão de `approvals.spec.ts`: sobe
 * `BillingModule` + `DbModule` reais via Supertest, só `JwtAuthGuard` sobrescrito.
 * `AiGovernanceGuard`/`OrgAdminGuard` rodam de VERDADE contra o banco de teste real.
 *
 * `GET /billing/ai-card` é 100% DB (soma `ai_runs` + lê o snapshot já persistido de
 * `platform_installation_status` pelo heartbeat — `PlatformOperationsService
 * .getIaKbBillingSnapshot`, nunca uma chamada ao vivo ao CMSaaS). `POST /billing/ai-proxy-test`
 * DISPARA uma chamada de IA real com custo real — coberto aqui só pelo caminho de NEGAÇÃO
 * (`OrgAdminGuard` recusa antes do handler); a chamada real ao CMSaaS fica fora do escopo
 * deste teste de integração (exigiria credencial/rede reais, doc 18 princípio 2 —
 * "sem preciosismo").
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

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, BillingModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("billing: card de custo de IA e guardas de dinheiro real (Supertest)", () => {
  let org: SyntheticOrg;
  let governor: SyntheticUser;
  let plainMember: SyntheticUser;
  let governorApp: NestFastifyApplication;
  let plainMemberApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-billing");
    governor = await createSyntheticUser(org, "governor@billing.test", "member");
    // Capacidade real `ai.governance` (migration 0036) — só o perfil `gestor-comercial` tem,
    // enforced de verdade por `AiGovernanceGuard` (lê `permission_profiles.capabilities`).
    await assignProfileBySlug(org, governor.id, "gestor-comercial");
    plainMember = await createSyntheticUser(org, "plain@billing.test", "member");

    // 2 execuções reais de IA no mês corrente (`ai_current_month_key` da org sintética já
    // nasce = mês atual, migration 0012) — uma de agente, uma de sistema (Fase 2 do doc 14:
    // o card TEM que somar as duas, não só as do catálogo de agentes).
    await getMigratorDb()
      .insertInto("ai_runs")
      .values([
        {
          organization_id: org.id,
          agent_key: "qualidade-crm",
          provider: "anthropic",
          model: "claude-x-test",
          pricing_source: "catalog",
          cost_usd: "0.100000",
          tokens_input: 1000,
          tokens_output: 200,
        },
        {
          organization_id: org.id,
          agent_key: "sistema:transcricao",
          provider: "anthropic",
          model: "claude-x-test",
          pricing_source: "fallback",
          cost_usd: "0.050000",
          tokens_input: 300,
          tokens_output: 50,
        },
      ])
      .execute();

    governorApp = await bootAppAs(governor, org);
    plainMemberApp = await bootAppAs(plainMember, org);
  });

  afterAll(async () => {
    await governorApp.close();
    await plainMemberApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("gestor-comercial (capacidade ai.governance) vê o card real: soma agente + sistema, orçamento default (caminho principal)", async () => {
    const res = await request(governorApp.getHttpServer()).get("/billing/ai-card").expect(200);
    expect(res.body.ownKeyEstimated.totalCostUsd).toBeCloseTo(0.15, 6);
    expect(res.body.ownKeyEstimated.agentCostUsd).toBeCloseTo(0.1, 6);
    expect(res.body.ownKeyEstimated.systemCostUsd).toBeCloseTo(0.05, 6);
    expect(res.body.ownKeyEstimated.fallbackPricedCostUsd).toBeCloseTo(0.05, 6);
    expect(res.body.ownKeyEstimated.runCount).toBe(2);
    expect(res.body.totalCostUsd).toBeCloseTo(0.15, 6);
    // Orçamento default da migration 0012 (`ai_monthly_budget_usd` = 20) — org sintética não
    // mexeu nisso.
    expect(res.body.budget.monthlyBudgetUsd).toBe(20);
    // Sem heartbeat do CMSaaS persistido em `platform_installation_status` para esta org
    // sintética: honestidade sobre dado ausente, nunca inventa um faturado-plataforma.
    expect(res.body.platformBilled.billedCostUsd).toBeNull();
  });

  it("member SEM capacidade ai.governance recebe 403 real ao tentar ver o card (dinheiro não é leitura livre)", async () => {
    const res = await request(plainMemberApp.getHttpServer()).get("/billing/ai-card").expect(403);
    expect(res.body.message).toContain("governança de IA");
  });

  it("member (não org_admin) recebe 403 real ao tentar disparar a chamada de IA de prova de governança — nunca chega a gastar dinheiro", async () => {
    const res = await request(plainMemberApp.getHttpServer())
      .post("/billing/ai-proxy-test")
      .send({ prompt: "teste" })
      .expect(403);
    expect(res.body.message).toContain("Administrador");
  });
});
