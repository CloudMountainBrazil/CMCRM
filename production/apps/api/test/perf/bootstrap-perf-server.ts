import "reflect-metadata";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { ApprovalsService } from "../../src/modules/approvals/approvals.service.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { ReportDefinitionsModule } from "../../src/modules/report-definitions/report-definitions.module.js";
import { ReportDefinitionsService } from "../../src/modules/report-definitions/report-definitions.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  setOrgDiscountThreshold,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Servidor de BENCHMARK (Fase 2, task #9 — baseline de performance k6). NÃO é
 * `src/main.ts` de produção nem um teste vitest: sobe um NestJS real (Fastify) escutando em
 * 127.0.0.1:3099, só com os módulos necessários para os 3 endpoints medidos (ApprovalsModule/
 * AnalyticsModule/ReportDefinitionsModule), mesmo padrão comprovado em
 * `test/integration/approvals.spec.ts` (Test.createTestingModule + overrideGuard(JwtAuthGuard)).
 * Semeia dados sintéticos reais (via `cmcrm_migrator`, mesmos helpers de `test/helpers/test-db.ts`)
 * antes de escutar, para os endpoints terem volume representativo — nunca medir contra banco
 * vazio. Roda com `tsx`, processo de vida curta controlado externamente (k6 baseline script).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando. Rode " +
      "`pnpm --filter db run test:setup` / confirme docker-compose.test.yml de pé antes.",
  );
}
// F5 do doc 17 (01/09/2026): as cinco variaveis KEYCLOAK_* que ficavam aqui sairam. Elas
// existiam para o boot da API nao abortar por falta de configuracao do provedor; desde a F4 o
// que o boot exige e o segredo da autenticacao propria, e um valor de teste basta.
process.env.AUTH_JWT_SECRET ??= "segredo-de-teste-de-performance-com-32-caracteres-ou-mais";

// Nunca em /tmp (diretório compartilhado, world-writable) — escreve dentro do próprio
// pacote, num arquivo já coberto por `.gitignore` (`.tmp/`), evitando o risco genérico de
// symlink/race em diretório público (sonarjs/publicly-writable-directories).
const PERF_STATE_FILE =
  process.env.PERF_STATE_FILE ?? path.resolve(here, "../../.tmp/perf-server-state.json");
const PORT = Number(process.env.PERF_SERVER_PORT ?? 3099);
const HOST = "127.0.0.1";
// Volume sintético: 80 empresas/oportunidades/propostas, threshold de desconto 10% —
// cerca de metade das propostas fica acima do limite (desconto sorteado 0-40%), gerando
// uma fila real de aprovações (nem todas 80, só as que passam do threshold).
const N_RECORDS = 80;
const DISCOUNT_THRESHOLD_PERCENT = 10;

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

async function seed(org: SyntheticOrg) {
  await setOrgDiscountThreshold(org, DISCOUNT_THRESHOLD_PERCENT);
  const pipelineStage = await createSyntheticPipelineStage(org);

  const proposalIds: string[] = [];
  let aboveThreshold = 0;
  for (let i = 0; i < N_RECORDS; i++) {
    const companyId = await createSyntheticCompany(org, `Empresa perf ${i}`);
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      `Oportunidade perf ${i}`,
    );
    // Desconto sintético variado 0-40% (determinístico por índice, não aleatório —
    // reprodutível entre execuções do baseline).
    const discountPercent = (i * 7) % 41;
    const proposal = await createSyntheticProposal(org, opportunityId, [
      {
        description: `Item de licença ${i}`,
        unitPrice: 500 + (i % 10) * 250,
        quantity: 1 + (i % 3),
        discountPercent,
      },
    ]);
    proposalIds.push(proposal.id);
    if (discountPercent > DISCOUNT_THRESHOLD_PERCENT) aboveThreshold++;
  }
  console.log(
    `[perf-seed] ${N_RECORDS} empresas/oportunidades/propostas criadas (${aboveThreshold} acima do limite de desconto de ${DISCOUNT_THRESHOLD_PERCENT}%).`,
  );
  return { proposalIds };
}

async function main() {
  const org = await createSyntheticOrg("fase02-perf-baseline");
  const admin = await createSyntheticUser(org, "admin@perf-baseline.test", "org_admin");
  const { proposalIds } = await seed(org);
  const tenantContext = { organizationId: org.id, userId: admin.id, actorUserId: admin.id };

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      ApprovalsModule,
      AnalyticsModule,
      ReportDefinitionsModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(admin, org))
    .compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  // Submete todas as propostas pelo fluxo real (ApprovalsService.submitProposal) — as que
  // estão acima do limite de desconto criam fila de aprovação real (linhas em `approvals`/
  // `approval_items`), exatamente o mesmo efeito que passaria pelo endpoint HTTP
  // `POST /approvals/proposal-submissions`; chamado direto no service (mesmo processo, já
  // dentro do módulo bootstrapado) só para não gastar tempo de seed em round-trips HTTP.
  const approvalsService = app.get(ApprovalsService);
  let approvalsCreated = 0;
  for (const proposalId of proposalIds) {
    const result = await approvalsService.submitProposal(tenantContext, admin.email, proposalId);
    if (result.requiresApproval) approvalsCreated++;
  }
  console.log(`[perf-seed] ${approvalsCreated} aprovações reais criadas na fila.`);

  // Definições de relatório reais (métrica pipeline_value/estágio/funil, sem período
  // obrigatório) para `GET /report-definitions` ter volume real para listar.
  const reportDefinitionsService = app.get(ReportDefinitionsService);
  const REPORT_DEFS = 8;
  for (let i = 0; i < REPORT_DEFS; i++) {
    await reportDefinitionsService.create(tenantContext, admin.email, {
      name: `Relatório perf ${i}`,
      metric: "pipeline_value",
      dimension: "estagio",
      chartType: "funil",
    });
  }
  console.log(`[perf-seed] ${REPORT_DEFS} definições de relatório criadas.`);

  mkdirSync(path.dirname(PERF_STATE_FILE), { recursive: true });
  writeFileSync(
    PERF_STATE_FILE,
    JSON.stringify({ organizationId: org.id, adminUserId: admin.id, pid: process.pid }, null, 2),
  );

  await app.listen(PORT, HOST);
  console.log(`[perf-server] READY em http://${HOST}:${PORT} (org=${org.id})`);
}

main().catch((err) => {
  console.error("[perf-server] falhou ao subir:", err);
  process.exit(1);
});
