import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { clamdFalso } from "../helpers/clamd-falso.js";
import type { Server } from "node:net";

/**
 * Ordem do dono (23/09/2026): o CMCRM recebe, valida (sha256) e ARMAZENA o PDF da proposta
 * vinda do Pre-Sales em `presales_proposal_provenance.document_storage_key` desde a F4 do doc
 * 16 — e, até esta entrega, nada nunca lia essa coluna de volta: zero rota de download em
 * `ProposalsController`, o único consumidor de `document_storage_key` no repositório inteiro
 * era a própria escrita (`presales-inbound.service.ts`). O arquivo chegava e morria em disco.
 *
 * Teste de INTEGRAÇÃO real (Supertest, mesmo padrão de `approvals.spec.ts`): sobe
 * `ProposalsModule` de verdade — só `JwtAuthGuard` é mockado — contra o banco de teste real,
 * com um arquivo físico de verdade em `FILESYSTEM_STORAGE_ROOT`, reproduzindo o caso medido
 * hoje (documento de 57333 bytes, `application/pdf`, sha256 já gravado). Prova as duas pontas
 * do critério de aceite: o BYTE que sai é o mesmo que entrou (hash), e quem não tem acesso à
 * oportunidade dona não baixa nada (404, mesmo padrão de não vazar existência já usado no
 * resto do produto).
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
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      ProposalsModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("proposals: download do documento real recebido do Pre-Sales (Supertest)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let storageRoot: string;
  let proposalId: string;
  let opportunityIdDaProposta: string;
  let documentSha256: string;
  const DOCUMENT_SIZE_BYTES = 57333;
  let antivirus: Server;
  let resposta = "stream: OK";

  beforeAll(async () => {
    org = await createSyntheticOrg("fase-proposals-download");
    admin = await createSyntheticUser(org, "admin@proposals-download.test", "org_admin");

    const companyId = await createSyntheticCompany(org, "Empresa teste download");
    const pipelineStage = await createSyntheticPipelineStage(org);
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Negócio teste download de proposta",
    );
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Item único", unitPrice: 1000, discountPercent: 0 },
    ]);
    proposalId = proposal.id;
    opportunityIdDaProposta = opportunityId;

    const demanda = await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: `dem-download-${proposalId.slice(0, 8)}`,
        sequence: 1,
        idempotency_key: `idem-download-${proposalId.slice(0, 8)}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Mesmo conteúdo repetido até fechar exatamente no tamanho medido pelo dono hoje
    // (57333 bytes) — o valor importa menos que provar que ENTRA X bytes, SAI X bytes, mesmo
    // hash.
    const conteudo = Buffer.alloc(DOCUMENT_SIZE_BYTES, "%PDF-1.4 conteudo sintetico de teste ");
    documentSha256 = createHash("sha256").update(conteudo).digest("hex");
    const storageKey = "presales-proposals/teste-download";

    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-proposals-download-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;
    const dir = join(storageRoot, org.id, "presales-proposals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(storageRoot, org.id, storageKey), conteudo);

    await getMigratorDb()
      .insertInto("presales_proposal_provenance")
      .values({
        organization_id: org.id,
        proposal_id: proposalId,
        demand_id: demanda.id,
        presales_proposal_id: "prop_teste_download",
        presales_version: 1,
        presales_status: "approved",
        items_matched: 1,
        items_unmatched: 0,
        received_at: new Date().toISOString(),
        document_filename: "proposta-v1.pdf",
        document_mime_type: "application/pdf",
        document_size_bytes: DOCUMENT_SIZE_BYTES,
        document_sha256: documentSha256,
        document_storage_key: storageKey,
        document_uploaded_at: new Date().toISOString(),
      } as never)
      .execute();

    antivirus = await clamdFalso(() => resposta);
    adminApp = await bootAppAs(admin, org);
  });

  afterAll(async () => {
    await adminApp.close();
    antivirus.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  it("devolve o PDF real — mesmo Content-Type, mesmo tamanho e mesmo sha256 do que foi guardado", async () => {
    const res = await request(adminApp.getHttpServer())
      .get(`/proposals/${proposalId}/document`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);

    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toContain("proposta-v1.pdf");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");

    const corpo = res.body as Buffer;
    expect(corpo).toHaveLength(DOCUMENT_SIZE_BYTES);
    expect(createHash("sha256").update(corpo).digest("hex")).toBe(documentSha256);
  });

  it("reprovado pelo antivírus ou sem resposta dele, o PDF do CMPCP não sai", async () => {
    const baixar = () =>
      request(adminApp.getHttpServer())
        .get(`/proposals/${proposalId}/document`)
        .set("Authorization", "Bearer fake-token");
    resposta = "stream: Eicar-Test-Signature FOUND";
    expect((await baixar()).status).toBe(403);
    resposta = "stream: falha interna ERROR";
    expect((await baixar()).status).toBe(503);
    resposta = "stream: OK";
    expect((await baixar()).status).toBe(200);
  });

  it("CRM-ENT: a lista da oportunidade traz o arquivo à vista (nome e tamanho), para o botão do cartão e a aba Documentos", async () => {
    const lista = await request(adminApp.getHttpServer())
      .get(`/proposals?opportunityId=${opportunityIdDaProposta}`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const item = (lista.body as Array<Record<string, unknown>>).find((p) => p.id === proposalId);
    expect(item).toMatchObject({ documentFilename: "proposta-v1.pdf" });
    expect(Number(item?.documentSizeBytes)).toBe(DOCUMENT_SIZE_BYTES);
  });

  it("usuário sem acesso à oportunidade dona não baixa o documento (404, não vaza existência)", async () => {
    const preVendas = await createSyntheticUser(
      org,
      "pre-vendas-sem-acesso@proposals-download.test",
      "member",
    );
    await assignProfileBySlug(org, preVendas.id, "pre-vendas");
    const appSemAcesso = await bootAppAs(preVendas, org);
    try {
      const res = await request(appSemAcesso.getHttpServer())
        .get(`/proposals/${proposalId}/document`)
        .set("Authorization", "Bearer fake-token")
        .expect(404);
      expect(res.body.message).toMatch(/proposta não encontrada/);
    } finally {
      await appSemAcesso.close();
    }
  });
});
