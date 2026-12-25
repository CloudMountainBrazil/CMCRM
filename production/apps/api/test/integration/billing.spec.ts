import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { ValidationPipe } from "@nestjs/common";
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

/**
 * `AiUsageService` le `CMSAAS_INSTALLATION_API_KEY` de `process.env`, e o `.env` de `apps/api`
 * tem a chave real desta instalacao — sem zerar aqui, um teste de integracao sairia pela rede
 * ate `saasmanager-01` e passaria a depender dele estar de pe. Zerada, o servico exercita o
 * caminho real de origem indisponivel: `cmsaasAvailable: false`, faturado `null` (nunca 0) e
 * as execucoes locais de `ai_runs` ainda visiveis. `ConfigModule` nao repoe o valor: dotenv nao
 * sobrescreve chave ja presente em `process.env`.
 */
function semChaveDoCmsaas(): void {
  process.env.CMSAAS_INSTALLATION_API_KEY = "";
}

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, BillingModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  // O MESMO pipe global de `main.ts` (`whitelist` + `forbidNonWhitelisted` + `transform`). Sem
  // ele, o app de teste aceita entrada que o app real recusa — e um DTO que so existe para
  // recusar entrada invalida nunca seria exercitado aqui.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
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

    semChaveDoCmsaas();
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
    // Custo bruto e margem sao dado da PLATAFORMA: o campo saiu do contrato, nao virou `null`.
    // Devolver `null` para um numero que a instalacao nao pode ver parece defeito de dado em
    // vez de fronteira deliberada.
    expect(res.body.platformBilled).not.toHaveProperty("realCostUsd");
    expect(JSON.stringify(res.body)).not.toMatch(/markup|real_?[Cc]ost/);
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

  /**
   * Consumo de IA (doc 19) — a leitura que substitui o cadastro de chave. Aqui o CMSaaS esta
   * deliberadamente indisponivel (ver `semChaveDoCmsaas`), que e o caso mais facil de errar:
   * a tela nao pode mostrar zero no lugar de "nao deu para saber", e as execucoes que ESTA
   * instalacao registrou nao podem sumir junto com a origem que caiu.
   */
  it("consumo por usuario: origem faturada indisponivel nao vira zero, e as execucoes locais continuam visiveis", async () => {
    const res = await request(governorApp.getHttpServer())
      .get("/billing/ai-usage?groupBy=user")
      .expect(200);

    expect(res.body.groupBy).toBe("user");
    expect(res.body.cmsaasAvailable).toBe(false);
    expect(res.body.cmsaasError).toBeTruthy();
    // `null`, nao `0` — a diferenca entre "nao gastou" e "nao deu para saber".
    expect(res.body.totalBilledCostUsd).toBeNull();
    expect(res.body.totalBilledCalls).toBeNull();

    // As 2 execucoes inseridas no `beforeAll` nao tem `created_by_user_id`: viram UMA linha
    // sem pessoa, com rotulo proprio, nunca descartada e nunca fundida com uma pessoa.
    expect(res.body.totalLocalRuns).toBe(2);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].key).toBeNull();
    expect(res.body.rows[0].label).toBe("Automático (sem pessoa)");
    expect(res.body.rows[0].localRuns).toBe(2);
    expect(res.body.rows[0].localInputTokens).toBe(1300);
    // Dinheiro so existe do lado faturado: a fonte local nunca ganha um valor estimado.
    expect(res.body.rows[0].billedCostUsd).toBeNull();
  });

  it("consumo por tarefa: so sistema:<tarefa> tem tarefa; agente fica na linha sem tarefa e a soma fecha", async () => {
    const res = await request(governorApp.getHttpServer())
      .get("/billing/ai-usage?groupBy=task")
      .expect(200);

    // Das 2 execucoes, so `sistema:transcricao` tem tarefa; `qualidade-crm` e agente e conta na
    // linha sem tarefa (nunca listado como tarefa).
    const linhas = res.body.rows as { key: string | null; localRuns: number }[];
    expect(linhas.map((l) => l.key).sort()).toEqual([null, "transcricao"].sort());
    expect(linhas.map((l) => l.localRuns)).toEqual([1, 1]);

    // CMCRM-057 (QA F2, 08/11/2026): o cartao do topo ("execucoes registradas") e o TOTAL do
    // ciclo, nao o total DESTE recorte -- antes ele lia a mesma soma filtrada de lerLocais(),
    // que em "task" so conta sistema:*, e caia para 1 so por trocar de aba, com a execucao de
    // agente (qualidade-crm) ainda la, so fora do filtro. As 2 execucoes do beforeAll continuam
    // as 2, troque a aba que troque.
    expect(res.body.totalLocalRuns).toBe(2);
  });

  it("groupBy fora da lista e recusado com 400 pelo proprio DTO, antes de virar chamada externa", async () => {
    await request(governorApp.getHttpServer())
      .get("/billing/ai-usage?groupBy=organizacao")
      .expect(400);
  });

  it("member SEM capacidade ai.governance recebe 403 real no consumo de IA (dinheiro nao e leitura livre)", async () => {
    const res = await request(plainMemberApp.getHttpServer())
      .get("/billing/ai-usage?groupBy=user")
      .expect(403);
    expect(res.body.message).toContain("governança de IA");
  });

  /**
   * CMCRM-055 (QA F2, 08/11/2026): `GET /billing/ai-governance` passou a tentar o MESMO
   * agregado vivo do CMSaaS que `AiUsageService.getUsage` ja usava (`buscarCicloVivo`,
   * `billing.service.ts`), em vez de confiar so no snapshot do heartbeat. Sem chave do CMSaaS
   * configurada (`semChaveDoCmsaas()` do beforeAll), o caminho vivo tem que degradar para o
   * heartbeat SEM estourar 500 -- e para esta org sintetica, que nunca recebeu heartbeat
   * nenhum, o heartbeat tambem nao tem ciclo: a prova de que a tentativa viva nao quebra a
   * rota quando nao ha chave nem heartbeat.
   */
  it("governanca de IA tenta o agregado vivo e degrada para o heartbeat sem erro quando nao ha chave do CMSaaS", async () => {
    const res = await request(governorApp.getHttpServer())
      .get("/billing/ai-governance")
      .expect(200);

    expect(res.body.billing_cycle).toBeNull();
  });

  /**
   * U-INT-09-cmcrm (QA F2, 08/11/2026, INT-008/INT-017): `ia_kb_enabled` gateava a tela pelo
   * módulo `ia_kb` da licença -- módulo que o CMSaaS (Fase 11) PAROU de listar para toda
   * instalação, porque a IA gerenciada passou a ser BASE do produto, não add-on. O campo saiu
   * do DTO (nunca mais `false` por módulo ausente, que é o que este teste prova continuar
   * ausente -- antes do conserto ele vinha `false` mesmo com a IA sendo roteada e faturada de
   * verdade pelo CMSaaS por trás do botão "desabilitado").
   */
  it("governanca de IA nao gateia mais por modulo ia_kb (campo removido do DTO)", async () => {
    const res = await request(governorApp.getHttpServer())
      .get("/billing/ai-governance")
      .expect(200);

    expect(res.body.ia_kb_enabled).toBeUndefined();
  });
});
