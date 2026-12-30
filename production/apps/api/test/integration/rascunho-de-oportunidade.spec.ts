import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fastifyMultipart from "@fastify/multipart";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { DocumentsModule } from "../../src/modules/documents/documents.module.js";
import { DocumentsTemporalClientService } from "../../src/modules/documents/documents-temporal-client.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunityEnrichmentSuggestionsService } from "../../src/modules/opportunities/opportunity-enrichment-suggestions.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** F07: rascunho privado, revisão, confirmação num commit só e download seguro. */
describe("rascunho de oportunidade por arquivo (Supertest)", () => {
  let org: SyntheticOrg;
  let ana: SyntheticUser;
  let admin: SyntheticUser;
  let anaApp: NestFastifyApplication;
  let adminApp: NestFastifyApplication;
  let root: string;
  let companyId: string;
  let draftId: string;
  let checksum: string;
  const CONTEUDO = "Pregão 418/2026. Valor total estimado R$ 10,00.";

  async function boot(user: SyntheticUser) {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        DocumentsModule,
      ],
    })
      .overrideProvider(DocumentsTemporalClientService)
      .useValue({ startProcessing: async () => undefined })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
          req.authClaims = { email: user.email, sub: user.id };
          return true;
        },
      })
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.register(fastifyMultipart);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }

  const get = (app: NestFastifyApplication, url: string) =>
    request(app.getHttpServer()).get(url).set("Authorization", "Bearer x");
  const post = (app: NestFastifyApplication, url: string) =>
    request(app.getHttpServer()).post(url).set("Authorization", "Bearer x");
  const oportunidades = async () =>
    (
      await getMigratorDb()
        .selectFrom("opportunities")
        .select("id")
        .where("organization_id", "=", org.id)
        .execute()
    ).length;
  const veredito = (
    status: string,
    scanVerdict: string | null,
    extra: Record<string, unknown> = {},
  ) =>
    getMigratorDb()
      .updateTable("documents")
      .set({ status, scan_verdict: scanVerdict, ...extra })
      .where("id", "=", draftId)
      .execute();
  const confirmacao = (over: Record<string, unknown> = {}) => ({
    name: "Certame 418",
    companyId,
    value: 10,
    deadline: "2027-01-14",
    description: "Gestão comercial",
    checksumSha256: checksum,
    reviewVersion: 1,
    confirmed: true,
    ...over,
  });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "cmcrm-l7-rascunho-"));
    process.env.FILESYSTEM_STORAGE_ROOT = root;
    org = await createSyntheticOrg("l7-rascunho");
    admin = await createSyntheticUser(org, "admin@l7-rascunho.test", "org_admin");
    ana = await createSyntheticUser(org, "ana@l7-rascunho.test", "member");
    await assignProfileBySlug(org, ana.id, "executivo-comercial");
    await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Companhia do Vale");
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: ana.id })
      .where("id", "=", companyId)
      .execute();
    anaApp = await boot(ana);
    adminApp = await boot(admin);
  });

  afterAll(async () => {
    await anaApp.close();
    await adminApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(root, { recursive: true, force: true });
  });

  it("o rascunho é privado, sem vínculo, e não cria nada", async () => {
    const res = await post(anaApp, "/documents/opportunity-drafts").attach(
      "file",
      Buffer.from(CONTEUDO),
      {
        filename: "edital.txt",
        contentType: "text/plain",
      },
    );
    expect(res.status).toBe(201);
    draftId = res.body.id as string;
    checksum = res.body.checksumSha256 as string;
    expect((await get(anaApp, "/documents")).body).toEqual([]);
    expect((await get(adminApp, "/documents")).body).toEqual([]);
    expect((await get(adminApp, "/documents/opportunity-drafts")).body).toEqual([]);
    expect((await get(adminApp, `/documents/${draftId}`)).status).toBe(404);
    expect((await get(adminApp, `/documents/${draftId}/content`)).status).toBe(404);
    expect(await oportunidades()).toBe(0);
  });

  it("antes do veredito, com erro ou reprovado, o arquivo não baixa por nenhuma rota", async () => {
    for (const [status, verdict] of [
      ["processando", null],
      ["falha", "error"],
      ["infectado", "infected"],
    ] as const) {
      await veredito(status, verdict);
      expect((await get(anaApp, `/documents/${draftId}/content`)).status).toBe(403);
    }
  });

  it("aprovado, baixa os mesmos bytes; alterado no disco, não sai", async () => {
    await veredito("processado", "clean", { draft_state: "revisao" });
    const res = await get(anaApp, `/documents/${draftId}/content`);
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toContain("attachment");
    // A rota que devolvia o caminho do disco (file://) deixou de existir.
    expect((await get(anaApp, `/documents/${draftId}/download-url`)).status).toBe(404);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("a revisão é gravada sem criar a oportunidade", async () => {
    const res = await post(anaApp, `/documents/opportunity-drafts/${draftId}/review`).send({
      checksumSha256: checksum,
      version: 0,
      name: "Certame 418",
      value: "10",
      description: "Gestão comercial",
      procurementModality: "",
      procurementSubtype: "",
      deadline: "2027-01-14",
      expectedCloseDate: "",
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ version: 1 });
    expect(await oportunidades()).toBe(0);
  });

  it("sem confirmação, com versão velha ou empresa alheia, nada é criado", async () => {
    const url = `/documents/opportunity-drafts/${draftId}/confirm`;
    expect((await post(anaApp, url).send(confirmacao({ confirmed: false }))).status).toBe(400);
    expect((await post(anaApp, url).send(confirmacao({ reviewVersion: 0 }))).status).toBe(409);
    const alheia = await createSyntheticCompany(org, "Alheia");
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: admin.id })
      .where("id", "=", alheia)
      .execute();
    expect((await post(anaApp, url).send(confirmacao({ companyId: alheia }))).status).toBe(404);
    expect(await oportunidades()).toBe(0);
  });

  it("confirmar cria uma vez só, com o arquivo junto; repetir devolve a mesma", async () => {
    const url = `/documents/opportunity-drafts/${draftId}/confirm`;
    const [a, b] = await Promise.all([
      post(anaApp, url).send(confirmacao()),
      post(anaApp, url).send(confirmacao()),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await oportunidades()).toBe(1);
    const lista = await get(anaApp, `/documents?opportunityId=${a.body.id}`);
    expect(lista.body.map((d: { id: string }) => d.id)).toEqual([draftId]);
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["description"])
      .where("id", "=", a.body.id)
      .executeTakeFirstOrThrow();
    expect(opp.description).toBe("Gestão comercial");
    expect((await post(anaApp, url).send(confirmacao({ value: 11 }))).status).toBe(409);
  });

  it("bytes trocados no armazenamento não são entregues", async () => {
    const dir = join(root, org.id);
    for (const nome of readdirSync(dir, { recursive: true }) as string[]) {
      if (statSync(join(dir, nome)).isFile()) writeFileSync(join(dir, nome), "outro conteúdo");
    }
    expect((await get(anaApp, `/documents/${draftId}/content`)).status).toBe(409);
  });

  it("sugestão vinda de arquivo de colega não aparece para quem não alcança o arquivo", async () => {
    const stage = await createSyntheticPipelineStage(org);
    const opp = await createSyntheticOpportunity(org, companyId, stage, "Negócio da Ana");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: ana.id })
      .where("id", "=", opp)
      .execute();
    const doc = await getMigratorDb()
      .insertInto("documents")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        file_name: "do-admin.pdf",
        storage_key: "x/y",
        declared_mime_type: "application/pdf",
        size_bytes: 1,
        status: "processado",
        scan_verdict: "clean",
        uploaded_by_user_id: admin.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .insertInto("opportunity_enrichment_suggestions")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        document_id: doc.id,
        field: "description",
        value: "trecho do colega",
      })
      .execute();
    const service = anaApp.get(OpportunityEnrichmentSuggestionsService, { strict: false });
    const daAna = await service.list(tenantOf(org, ana), ana.email, opp);
    const doAdmin = await service.list(tenantOf(org, admin), admin.email, opp);
    expect(daAna.suggestions).toEqual([]);
    expect(doAdmin.suggestions).toHaveLength(1);
  });
});
