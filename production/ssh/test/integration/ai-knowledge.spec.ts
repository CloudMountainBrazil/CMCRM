import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiKnowledgeModule } from "../../src/modules/ai-knowledge/ai-knowledge.module.js";
import { AiKnowledgeService } from "../../src/modules/ai-knowledge/ai-knowledge.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { exceptionFactoryEmPortugues } from "../../src/common/validation-exception-factory.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Módulo `ai-knowledge` (219 linhas, 3 arquivos) sem nenhuma cobertura até esta suíte — ordem
 * do dono de 19/09/2026. Base de conhecimento corporativo curado (doc 01 §10.4), restrita ao
 * Administrador da Organização (`OrgAdminGuard` real nas 3 rotas). `findRelevant()` não tem
 * rota HTTP própria — é consumido só internamente por `ai-agents` (`ai-agents.module.ts`) —,
 * por isso é exercitado chamando o SERVIÇO direto, mesmo padrão de `ApprovalTiersService` em
 * `approvals.spec.ts`.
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
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AiKnowledgeModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  // U-CRMB-09 (QA F3, 09/11/2026, CMCRM-054): mesmo pipe global que main.ts usa -- sem ele,
  // class-validator nunca roda e o DTO que exige title/content (ver create-knowledge-entry.dto.ts)
  // nao e exercitado, mesmo padrao de approvals.spec.ts/U-CRMB-14.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: exceptionFactoryEmPortugues,
    }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("ai-knowledge: base de conhecimento curada, restrita ao org_admin (Supertest)", () => {
  let org: SyntheticOrg;
  let otherOrg: SyntheticOrg;
  let admin: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let member: SyntheticUser;
  let memberApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase-ai-knowledge");
    otherOrg = await createSyntheticOrg("fase-ai-knowledge-other");
    admin = await createSyntheticUser(org, "admin@ai-knowledge.test", "org_admin");
    adminApp = await bootAppAs(admin, org);
    // gestor-comercial: tem `ai.governance` mas não é org_admin — prova que a rota é
    // restrita ao papel estrutural, não a qualquer capacidade de IA.
    member = await createSyntheticUser(org, "gestor@ai-knowledge.test", "member");
    await assignProfileBySlug(org, member.id, "gestor-comercial");
    memberApp = await bootAppAs(member, org);
  });

  afterAll(async () => {
    await adminApp.close();
    await memberApp.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(otherOrg.id);
    await closeTestDbConnections();
  });

  it("create: org_admin cria entrada real de conhecimento com tags e fonte", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .send({
        title: "Política de desconto",
        content: "Descontos acima de 10% exigem aprovação do gestor.",
        tags: ["politica", "desconto"],
        source: "manual-comercial-2026",
      })
      .expect(201);

    expect(res.body.title).toBe("Política de desconto");
    expect(res.body.content).toBe("Descontos acima de 10% exigem aprovação do gestor.");
    expect(res.body.tags).toEqual(["politica", "desconto"]);
    expect(res.body.source).toBe("manual-comercial-2026");
    expect(res.body.createdByUserId).toBe(admin.id);
    expect(res.body.archivedAt).toBeNull();
  });

  it("create: título/conteúdo ausente é 400 com mensagem em pt-BR (U-CRMB-09, CMCRM-054)", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .send({})
      .expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining(["o título é obrigatório", expect.stringContaining("content")]),
    );
  });

  it("create: gestor-comercial com ai.governance é recusado com 403 real — a rota é restrita a org_admin", async () => {
    const res = await request(memberApp.getHttpServer())
      .post("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .send({ title: "Não deve entrar", content: "Conteúdo qualquer" })
      .expect(403);
    expect(res.body.message).toMatch(/Administrador da Organização/);
  });

  it("list: esconde arquivada por padrão, mostra com includeArchived=true", async () => {
    const created = await request(adminApp.getHttpServer())
      .post("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .send({ title: "Entrada a arquivar", content: "Conteúdo original" })
      .expect(201);

    await request(adminApp.getHttpServer())
      .patch(`/ai-knowledge/${created.body.id}`)
      .set("Authorization", "Bearer fake-token")
      .send({ archived: true })
      .expect(200);

    const listaPadrao = await request(adminApp.getHttpServer())
      .get("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(listaPadrao.body.some((e: { id: string }) => e.id === created.body.id)).toBe(false);

    const listaComArquivadas = await request(adminApp.getHttpServer())
      .get("/ai-knowledge")
      .query({ includeArchived: "true" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const arquivada = listaComArquivadas.body.find((e: { id: string }) => e.id === created.body.id);
    expect(arquivada).toBeDefined();
    expect(arquivada.archivedAt).not.toBeNull();
  });

  it("update: edita título/conteúdo real e reverte arquivamento (archived=false)", async () => {
    const created = await request(adminApp.getHttpServer())
      .post("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .send({ title: "Título original", content: "Conteúdo original" })
      .expect(201);

    await request(adminApp.getHttpServer())
      .patch(`/ai-knowledge/${created.body.id}`)
      .set("Authorization", "Bearer fake-token")
      .send({ title: "Título editado", archived: true })
      .expect(200);
    await request(adminApp.getHttpServer())
      .patch(`/ai-knowledge/${created.body.id}`)
      .set("Authorization", "Bearer fake-token")
      .send({ archived: false })
      .expect(200);

    const lista = await request(adminApp.getHttpServer())
      .get("/ai-knowledge")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const entrada = lista.body.find((e: { id: string }) => e.id === created.body.id);
    expect(entrada.title).toBe("Título editado");
    expect(entrada.archivedAt).toBeNull();
  });

  it("update: entrada inexistente é 404 real", async () => {
    const res = await request(adminApp.getHttpServer())
      .patch("/ai-knowledge/00000000-0000-0000-0000-000000000000")
      .set("Authorization", "Bearer fake-token")
      .send({ title: "Não existe" })
      .expect(404);
    expect(res.body.message).toMatch(/entrada de conhecimento não encontrada/);
  });

  it("isolamento entre organizações: a lista de uma org nunca inclui entrada de outra", async () => {
    const otherAdmin = await createSyntheticUser(
      otherOrg,
      "admin@ai-knowledge-other.test",
      "org_admin",
    );
    const otherApp = await bootAppAs(otherAdmin, otherOrg);
    try {
      const createdInOrg = await request(adminApp.getHttpServer())
        .post("/ai-knowledge")
        .set("Authorization", "Bearer fake-token")
        .send({ title: "Entrada exclusiva da org A", content: "Conteúdo A" })
        .expect(201);

      const listaOtherOrg = await request(otherApp.getHttpServer())
        .get("/ai-knowledge")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      expect(listaOtherOrg.body.some((e: { id: string }) => e.id === createdInOrg.body.id)).toBe(
        false,
      );

      // findById direto pelo serviço, contra o tenant errado: NotFoundException real, nunca
      // vaza o conteúdo da org A para quem consulta pelo contexto da org B.
      const moduleRef = await Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AiKnowledgeModule],
      }).compile();
      const service = moduleRef.get(AiKnowledgeService);
      try {
        await expect(service.findById(tenantOf(otherOrg), createdInOrg.body.id)).rejects.toThrow(
          /não encontrada/,
        );
        const found = await service.findById(tenantOf(org), createdInOrg.body.id);
        expect(found.title).toBe("Entrada exclusiva da org A");
      } finally {
        await moduleRef.close();
      }
    } finally {
      await otherApp.close();
    }
  });

  it("findRelevant: busca textual por título/conteúdo (ILIKE), ignora arquivada e respeita o tenant", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AiKnowledgeModule],
    }).compile();
    const service = moduleRef.get(AiKnowledgeService);
    try {
      const alvo = await service.create(tenantOf(org), admin.email, {
        title: "Processo de renovação de contrato",
        content: "Conteúdo sobre renovação",
      });
      const arquivada = await service.create(tenantOf(org), admin.email, {
        title: "Processo de renovação arquivado",
        content: "Não deve aparecer",
      });
      await service.update(tenantOf(org), arquivada.id, { archived: true });

      const resultado = await service.findRelevant(tenantOf(org), "renovação", 5);
      const ids = resultado.map((r) => r.id);
      expect(ids).toContain(alvo.id);
      expect(ids).not.toContain(arquivada.id);

      // termo que não bate com nada: lista vazia, não "top N genérico" por engano.
      const semResultado = await service.findRelevant(tenantOf(org), "termo-inexistente-xyz", 5);
      expect(semResultado).toHaveLength(0);

      // termo vazio: cai no fallback documentado (mais recentes, não arquivadas), sem vazar a
      // arquivada.
      const semTermo = await service.findRelevant(tenantOf(org), "", 5);
      expect(semTermo.some((r) => r.id === arquivada.id)).toBe(false);

      // tenant errado nunca vê a entrada da org A, mesmo com o termo exato.
      const deOutroTenant = await service.findRelevant(tenantOf(otherOrg), "renovação", 5);
      expect(deOutroTenant.some((r) => r.id === alvo.id)).toBe(false);
    } finally {
      await moduleRef.close();
    }
  });
});
