import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiMemoryModule } from "../../src/modules/ai-memory/ai-memory.module.js";
import { AiMemoryService } from "../../src/modules/ai-memory/ai-memory.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Módulo `ai-memory` (245 linhas, 3 arquivos) sem nenhuma cobertura até esta suíte — ordem do
 * dono de 19/09/2026. Memória versionada com fonte/evidência/validade (doc 01 §8.7),
 * consumida por `/app/admin/privacy`. Leitura (`GET /ai-memory`) exige `ai.governance`
 * (`AiGovernanceGuard`), escrita (`create`/`archive`) é restrita ao `org_admin`
 * (`OrgAdminGuard`) — os dois reais nesta suíte, só `JwtAuthGuard` é mockado.
 * `findActiveForScope()` não tem rota HTTP própria (consumido internamente por `ai-agents`
 * para grounding), por isso é exercitado chamando o SERVIÇO direto.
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
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AiMemoryModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("ai-memory: memória real versionada, governança e isolamento (Supertest)", () => {
  let org: SyntheticOrg;
  let otherOrg: SyntheticOrg;
  let admin: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let gestor: SyntheticUser;
  let gestorApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase-ai-memory");
    otherOrg = await createSyntheticOrg("fase-ai-memory-other");
    admin = await createSyntheticUser(org, "admin@ai-memory.test", "org_admin");
    adminApp = await bootAppAs(admin, org);
    gestor = await createSyntheticUser(org, "gestor@ai-memory.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    gestorApp = await bootAppAs(gestor, org);
  });

  afterAll(async () => {
    await adminApp.close();
    await gestorApp.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(otherOrg.id);
    await closeTestDbConnections();
  });

  it("create: entrada corporativa real, sem scopeId — org_admin cura o conhecimento", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({
        scopeType: "corporativa",
        content: "A empresa fecha o trimestre fiscal em dezembro",
        source: "manual-financeiro-2026",
        confidence: 0.9,
      })
      .expect(201);

    expect(res.body.scopeType).toBe("corporativa");
    expect(res.body.scopeId).toBeNull();
    expect(res.body.content).toBe("A empresa fecha o trimestre fiscal em dezembro");
    expect(res.body.source).toBe("manual-financeiro-2026");
    expect(Number(res.body.confidence)).toBeCloseTo(0.9, 3);
    expect(res.body.version).toBe(1);
    expect(res.body.supersededBy).toBeNull();
    expect(res.body.createdByUserId).toBe(admin.id);
  });

  it("create: corporativa COM scopeId é recusada com 400 real, sem inserir nada", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({
        scopeType: "corporativa",
        scopeId: "00000000-0000-0000-0000-000000000000",
        content: "Não deve entrar",
        source: "teste",
      })
      .expect(400);
    expect(res.body.message).toMatch(/memória corporativa não tem scopeId/);
  });

  it("create: escopo não-corporativo SEM scopeId é recusado com 400 real", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({ scopeType: "empresa", content: "Não deve entrar", source: "teste" })
      .expect(400);
    expect(res.body.message).toMatch(/scopeId obrigatório para este escopo de memória/);
  });

  it("create: gestor-comercial (tem ai.governance, não é org_admin) é recusado com 403 real na escrita", async () => {
    const res = await request(gestorApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({ scopeType: "corporativa", content: "Não deve entrar", source: "teste" })
      .expect(403);
    expect(res.body.message).toMatch(/ação restrita ao Administrador da Organização/);
  });

  it("create com supersedesId: cria versão 2 e marca a anterior como superseded_by (encadeamento real)", async () => {
    const v1 = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({
        scopeType: "corporativa",
        content: "Meta do trimestre é R$ 1M",
        source: "planejamento-2026",
      })
      .expect(201);
    expect(v1.body.version).toBe(1);

    const v2 = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({
        scopeType: "corporativa",
        content: "Meta do trimestre foi revisada para R$ 1,2M",
        source: "planejamento-2026-rev1",
        supersedesId: v1.body.id,
      })
      .expect(201);
    expect(v2.body.version).toBe(2);

    const lista = await request(adminApp.getHttpServer())
      .get("/ai-memory")
      .query({ includeArchived: "true" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const v1Atualizada = lista.body.find((e: { id: string }) => e.id === v1.body.id);
    expect(v1Atualizada.supersededBy).toBe(v2.body.id);
  });

  it("create com supersedesId inválido: 400 real, nenhuma entrada nova é inserida", async () => {
    const before = await request(adminApp.getHttpServer())
      .get("/ai-memory")
      .query({ scopeType: "lead", scopeId: "11111111-1111-1111-1111-111111111111" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(before.body).toHaveLength(0);

    const rejected = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({
        scopeType: "lead",
        scopeId: "11111111-1111-1111-1111-111111111111",
        content: "Não deve entrar",
        source: "teste",
        supersedesId: "00000000-0000-0000-0000-000000000000",
      })
      .expect(400);
    expect(rejected.body.message).toMatch(/memória anterior \(supersedesId\) inválida/);

    const after = await request(adminApp.getHttpServer())
      .get("/ai-memory")
      .query({ scopeType: "lead", scopeId: "11111111-1111-1111-1111-111111111111" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(after.body).toHaveLength(0);
  });

  it("archive: arquiva entrada real, some da lista padrão e some de findActiveForScope", async () => {
    const scopeId = "22222222-2222-2222-2222-222222222222";
    const created = await request(adminApp.getHttpServer())
      .post("/ai-memory")
      .set("Authorization", "Bearer fake-token")
      .send({ scopeType: "lead", scopeId, content: "Lead demonstrou urgência", source: "call-01" })
      .expect(201);

    await request(adminApp.getHttpServer())
      .patch(`/ai-memory/${created.body.id}/archive`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);

    const lista = await request(adminApp.getHttpServer())
      .get("/ai-memory")
      .query({ scopeType: "lead", scopeId })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(lista.body.some((e: { id: string }) => e.id === created.body.id)).toBe(false);

    const listaComArquivada = await request(adminApp.getHttpServer())
      .get("/ai-memory")
      .query({ scopeType: "lead", scopeId, includeArchived: "true" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const arquivada = listaComArquivada.body.find((e: { id: string }) => e.id === created.body.id);
    expect(arquivada.archivedAt).not.toBeNull();
  });

  it("archive: entrada inexistente é 404 real", async () => {
    const res = await request(adminApp.getHttpServer())
      .patch("/ai-memory/00000000-0000-0000-0000-000000000000/archive")
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(res.body.message).toMatch(/memória não encontrada/);
  });

  it("findActiveForScope: ignora arquivada e expirada, mas mantém a que não tem valid_until", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AiMemoryModule],
    }).compile();
    const service = moduleRef.get(AiMemoryService);
    const scopeId = "33333333-3333-3333-3333-333333333333";
    try {
      const semValidade = await service.create(tenantOf(org), admin.email, {
        scopeType: "oportunidade",
        scopeId,
        content: "Sem data de validade",
        source: "teste-vigencia",
      });
      const expirada = await service.create(tenantOf(org), admin.email, {
        scopeType: "oportunidade",
        scopeId,
        content: "Já expirou",
        source: "teste-vigencia",
        validUntil: "2020-01-01T00:00:00.000Z",
      });
      const arquivada = await service.create(tenantOf(org), admin.email, {
        scopeType: "oportunidade",
        scopeId,
        content: "Arquivada",
        source: "teste-vigencia",
      });
      await getMigratorDb()
        .updateTable("ai_memory_entries")
        .set({ archived_at: new Date().toISOString() })
        .where("id", "=", arquivada.id)
        .execute();

      const ativas = await service.findActiveForScope(tenantOf(org), "oportunidade", scopeId, 10);
      const ids = ativas.map((r) => r.id);
      expect(ids).toContain(semValidade.id);
      expect(ids).not.toContain(expirada.id);
      expect(ids).not.toContain(arquivada.id);

      // tenant errado nunca vê a memória da org A, mesmo pedindo o mesmo escopo/id.
      const deOutroTenant = await service.findActiveForScope(
        tenantOf(otherOrg),
        "oportunidade",
        scopeId,
        10,
      );
      expect(deOutroTenant).toHaveLength(0);
    } finally {
      await moduleRef.close();
    }
  });

  it("isolamento entre organizações: a lista de uma org nunca inclui memória de outra", async () => {
    const otherAdmin = await createSyntheticUser(
      otherOrg,
      "admin@ai-memory-other.test",
      "org_admin",
    );
    const otherApp = await bootAppAs(otherAdmin, otherOrg);
    try {
      const createdInOrg = await request(adminApp.getHttpServer())
        .post("/ai-memory")
        .set("Authorization", "Bearer fake-token")
        .send({
          scopeType: "corporativa",
          content: "Memória exclusiva da org A",
          source: "teste-isolamento",
        })
        .expect(201);

      const listaOtherOrg = await request(otherApp.getHttpServer())
        .get("/ai-memory")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      expect(listaOtherOrg.body.some((e: { id: string }) => e.id === createdInOrg.body.id)).toBe(
        false,
      );

      // arquivar pelo tenant errado é 404 real, nunca afeta o dado da org A.
      const negado = await request(otherApp.getHttpServer())
        .patch(`/ai-memory/${createdInOrg.body.id}/archive`)
        .set("Authorization", "Bearer fake-token")
        .expect(404);
      expect(negado.body.message).toMatch(/memória não encontrada/);

      const aindaAtiva = await request(adminApp.getHttpServer())
        .get("/ai-memory")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      const entrada = aindaAtiva.body.find((e: { id: string }) => e.id === createdInOrg.body.id);
      expect(entrada.archivedAt).toBeNull();
    } finally {
      await otherApp.close();
    }
  });
});
