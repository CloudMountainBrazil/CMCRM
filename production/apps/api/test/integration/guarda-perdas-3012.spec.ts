import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestMethod, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AiAutonomyController } from "../../src/modules/ai-autonomy/ai-autonomy.controller.js";
import { ApprovalsController } from "../../src/modules/approvals/approvals.controller.js";
import { ContingencyGrantsController } from "../../src/modules/cmiam-contingency/contingency-grants.controller.js";
import { CmpexAdminController } from "../../src/modules/cmpex/cmpex-admin.controller.js";
import { EntityMergesController } from "../../src/modules/dedup/entity-merges.controller.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { PipelinesController } from "../../src/modules/pipelines/pipelines.controller.js";
import { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
import { PrivacyController } from "../../src/modules/privacy/privacy.controller.js";
import { PrivacyModule } from "../../src/modules/privacy/privacy.module.js";
import { runTenantExport } from "../../../../infra/temporal/src/privacy/tenant-export-run.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Guarda contra perda (correção de 30/12/2026): as funções em uso que o pacote a portar não tem.
 * Portar por cima e sumir com rota, tabela, arquivo do titular ou exportação deixa isto vermelho.
 * O recorte de carteira é guardado por `executive-row-scope`, `carteira-recorte` e
 * `new-profile-scope`.
 */
type Classe = { prototype: object; name: string };
const ROTAS: Array<[Classe, keyof typeof RequestMethod, string]> = [
  [PrivacyController, "GET", "privacy/confirmacao"],
  [PrivacyController, "GET", "privacy/retention/preview"],
  [PrivacyController, "GET", "privacy/retention-policies/:dataType/preview"],
  [PrivacyController, "GET", "privacy/data-subject-requests/:id/preview"],
  [PrivacyController, "POST", "privacy/data-subject-requests/:id/file"],
  [PrivacyController, "POST", "privacy/data-subject-requests/:id/deliver"],
  [PrivacyController, "POST", "privacy/data-subject-requests/:id/responsible"],
  [PrivacyController, "GET", "privacy/export"],
  [PrivacyController, "POST", "privacy/export"],
  [PrivacyController, "POST", "privacy/export/:id/cancel"],
  [PrivacyController, "GET", "privacy/export/:id/file"],
  [PipelinesController, "GET", "pipelines/loss-reasons"],
  [PipelinesController, "GET", "pipelines/loss-reasons/all"],
  [PipelinesController, "POST", "pipelines/loss-reasons"],
  [PipelinesController, "PATCH", "pipelines/loss-reasons/:id"],
  [PipelinesController, "DELETE", "pipelines/loss-reasons/:id"],
  [ApprovalsController, "GET", "approvals/pending-count"],
  [ContingencyGrantsController, "GET", "auth/cmiam/contingency/grants"],
  [EntityMergesController, "GET", "entity-merges"],
  [CmpexAdminController, "POST", "integrations/cmpex/outbox/:id/discard"],
  [AiAutonomyController, "POST", "ai/autonomy/internal/ping"],
];

function rotasDe(classe: Classe): Set<string> {
  const base = String(Reflect.getMetadata("path", classe));
  const proto = classe.prototype as Record<string, unknown>;
  return new Set(
    Object.getOwnPropertyNames(proto).flatMap((nome) => {
      const alvo = Object.getOwnPropertyDescriptor(proto, nome)?.value as unknown;
      if (typeof alvo !== "function") return [];
      const metodo = Reflect.getMetadata("method", alvo) as number | undefined;
      if (metodo === undefined) return [];
      const fim = String(Reflect.getMetadata("path", alvo));
      const caminho = fim === "/" ? base : `${base}/${fim}`;
      return [`${RequestMethod[metodo]} ${caminho}`];
    }),
  );
}

describe("guarda contra perda: o que está em uso continua existindo", () => {
  it.each(ROTAS)("%o mantém %s %s", (classe, metodo, caminho) => {
    expect([...rotasDe(classe)]).toContain(`${metodo} ${caminho}`);
  });

  it("tabelas e colunas das migrações 0178 a 0185 continuam no esquema", async () => {
    const r = await sql<{ c: string }>`
      select table_name || '.' || column_name as c from information_schema.columns
       where table_schema = 'public'`.execute(getMigratorDb());
    const existentes = new Set(r.rows.map((x) => x.c));
    for (const coluna of [
      "opportunities.outcome_reason",
      "leads.status_reason",
      "platform_installation_status.heartbeat_failures",
      "tenant_exports.id",
      "data_subject_requests.responsible_user_id",
      "presales_demands.discarded_at",
      "erasure_text_jobs.id",
      "ai_execution_calls.calls",
    ]) {
      expect([...existentes]).toContain(coluna);
    }
  });
});

describe("guarda contra perda: arquivo do titular e exportação em segundo plano, por rota", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let app: NestFastifyApplication;
  let admin: SyntheticUser;
  let colega: SyntheticUser;
  let vendedor: SyntheticUser;
  let adminDeFora: SyntheticUser;
  let raiz: string;
  let titular: string;
  const iniciadas: string[] = [];

  const as = (user: SyntheticUser, organizacao: SyntheticOrg = org) => {
    const h = (r: request.Test) =>
      r
        .set("x-test-viewer-id", user.id)
        .set("x-test-viewer-email", user.email)
        .set("x-test-org", organizacao.id);
    const s = () => request(app.getHttpServer());
    return { get: (u: string) => h(s().get(u)), post: (u: string) => h(s().post(u)) };
  };

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), "guarda-3012-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("guarda");
    outra = await createSyntheticOrg("guarda-fora");
    const tag = org.id.slice(0, 8);
    admin = await createSyntheticUser(org, `admin-${tag}@guarda.test`, "org_admin");
    colega = await createSyntheticUser(org, `colega-${tag}@guarda.test`, "org_admin");
    vendedor = await createSyntheticUser(org, `vend-${tag}@guarda.test`, "member");
    await assignProfileBySlug(org, vendedor.id, "executivo-comercial");
    adminDeFora = await createSyntheticUser(outra, `fora-${tag}@guarda.test`, "org_admin");
    titular = await createSyntheticPerson(org, "Titular Guardado", ["titular@guarda.invalid"]);
    await createSyntheticPerson(org, "Terceiro Alheio", ["terceiro@guarda.invalid"]);
    await createSyntheticCompany(org, "Empresa do arquivo da organização");
    await createSyntheticCompany(outra, "Empresa de outra organização");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PrivacyModule,
      ],
    })
      .overrideProvider(PrivacyTemporalClientService)
      .useValue({
        startTenantExport: async (i: { exportId: string }) => void iniciadas.push(i.exportId),
      })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const userId = req.headers["x-test-viewer-id"] as string;
          const email = req.headers["x-test-viewer-email"] as string;
          const organizationId = req.headers["x-test-org"] as string;
          req.tenantContext = { organizationId, userId, actorUserId: userId };
          req.authClaims = { email, sub: userId };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (raiz) await rm(raiz, { recursive: true, force: true });
    if (org) await deleteSyntheticOrg(org.id);
    if (outra) await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("arquivo do titular: só administrador da organização; prepara antes de entregar", async () => {
    const pedido = await as(admin)
      .post("/privacy/data-subject-requests")
      .send({ kind: "acesso", subjectType: "pessoa", subjectId: titular });
    expect(pedido.status).toBe(201);
    const base = `/privacy/data-subject-requests/${pedido.body.id as string}`;
    const entrega = { forma: "email", resposta: "Enviado ao titular em anexo." };

    expect((await as(vendedor).post(`${base}/file`)).status).toBe(403);
    expect((await as(vendedor).post(`${base}/deliver`).send(entrega)).status).toBe(403);
    expect((await as(vendedor).post(`${base}/responsible`)).status).toBe(403);
    expect((await as(adminDeFora, outra).post(`${base}/file`)).status).toBe(404);

    const responsavel = await as(admin)
      .post(`${base}/responsible`)
      .send({ responsibleUserId: colega.id });
    expect(responsavel.status).toBe(201);
    const deFora = await as(admin)
      .post(`${base}/responsible`)
      .send({ responsibleUserId: adminDeFora.id });
    expect(deFora.status).toBeGreaterThanOrEqual(400);
    expect(deFora.status).toBeLessThan(500);

    expect((await as(admin).post(`${base}/deliver`).send(entrega)).status).toBe(400);
    const arquivo = await as(admin).post(`${base}/file`);
    expect(arquivo.status).toBe(201);
    expect(arquivo.body.conteudo).toContain("Titular Guardado");
    expect(arquivo.body.conteudo).not.toContain("Terceiro Alheio");
    const entregue = await as(admin).post(`${base}/deliver`).send(entrega);
    expect(entregue.status).toBe(201);
    expect(entregue.body.status).toBe("concluido");
  });

  it("exportação: pede, o worker gera depois, cancela, entrega só o da organização", async () => {
    expect((await as(vendedor).post("/privacy/export")).status).toBe(403);
    expect((await as(vendedor).get("/privacy/export")).status).toBe(403);

    const primeira = await as(admin).post("/privacy/export");
    expect(primeira.status).toBe(201);
    const id1 = primeira.body.exportacao.id as string;
    expect(primeira.body.exportacao.status).toBe("preparando");
    expect(iniciadas).toEqual([id1]);
    expect((await as(admin).post("/privacy/export")).status).toBe(409);
    expect((await as(admin).get(`/privacy/export/${id1}/file`)).status).toBe(404);
    const cancelada = await as(admin).post(`/privacy/export/${id1}/cancel`);
    expect(cancelada.body.exportacao.status).toBe("cancelado");

    const segunda = await as(admin).post("/privacy/export");
    const id2 = segunda.body.exportacao.id as string;
    const fim = await runTenantExport({
      db: getAppDb(),
      storageRoot: raiz,
      input: { organizationId: org.id, exportId: id2, actorUserId: admin.id },
      aoProgredir: async () => undefined,
    });
    expect(fim).toBe("pronto");
    expect((await as(admin).get("/privacy/export")).body.exportacao.status).toBe("pronto");
    expect((await as(vendedor).get(`/privacy/export/${id2}/file`)).status).toBe(403);
    expect((await as(adminDeFora, outra).get(`/privacy/export/${id2}/file`)).status).toBe(404);
    const arquivo = await as(admin).get(`/privacy/export/${id2}/file`);
    expect(arquivo.status).toBe(200);
    expect(arquivo.text).toContain("Empresa do arquivo da organização");
    expect(arquivo.text).not.toContain("Empresa de outra organização");
  }, 120000);
});
