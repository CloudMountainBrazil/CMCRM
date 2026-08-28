import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CopilotModule } from "../../src/modules/copilot/copilot.module.js";
import { AiAgentsService } from "../../src/modules/ai-agents/ai-agents.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Doc 18 §2 Fase 1, item 1 — `copilot` (execução de IA + guard de cota próprio) era um dos 4
 * módulos sem NENHUM teste de integração. Mesmo padrão de `approvals.spec.ts`: sobe
 * `CopilotModule` + `DbModule` reais via Supertest, só `JwtAuthGuard` sobrescrito.
 * `BusinessWriteGuard`/`CopilotRateLimitGuard` rodam de VERDADE.
 *
 * `AiAgentsService.run` é sobrescrito por um fake (a fronteira de despacho real de IA —
 * pipeline de orçamento/Temporal — está fora do escopo deste teste, exigiria worker/
 * credencial reais). Tudo em volta disso é real: persistência do turno do usuário ANTES do
 * disparo (histórico nunca perdido mesmo que o agente falhe depois), janela de contexto,
 * escopo de dono ("nunca a conversa de outro usuário", 404 sem vazar existência) e — o achado
 * de segurança real que deu origem a este módulo (Fase 20) — o rate limit end-to-end: a 13ª
 * mensagem no mesmo minuto recebe 429 de verdade, via HTTP, não só a unidade do guard isolado.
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

const fakeAiAgents = { run: async () => ({ runId: "fake-run-id-doc18-fase1" }) };

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    // F12 do doc 16: `PresalesService` (alcançado por este grafo de módulos) passou a injetar
    // `EventEmitter2` para o canal de push da aba PreSales — global em produção
    // (`app.module.ts`), mas `Test.createTestingModule` não herda módulos globais do app real,
    // então precisa entrar aqui, mesmo padrão que `ConfigModule` já seguia.
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      CopilotModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .overrideProvider(AiAgentsService)
    .useValue(fakeAiAgents)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("copilot: conversas pessoais, orçamento e cota real (Supertest)", () => {
  let org: SyntheticOrg;
  let viewer: SyntheticUser;
  let intruder: SyntheticUser;
  let viewerApp: NestFastifyApplication;
  let intruderApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-copilot");
    viewer = await createSyntheticUser(org, "viewer@copilot.test", "member");
    intruder = await createSyntheticUser(org, "intruder@copilot.test", "member");
    viewerApp = await bootAppAs(viewer, org);
    intruderApp = await bootAppAs(intruder, org);
  });

  afterAll(async () => {
    await viewerApp.close();
    await intruderApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("cria conversa e envia mensagem real — persiste o turno do usuário e dispara o agente (caminho principal)", async () => {
    const created = await request(viewerApp.getHttpServer())
      .post("/copilot/conversations")
      .send({ title: "Dúvida sobre oportunidade" })
      .expect(201);
    const conversationId = created.body.id as string;
    expect(created.body.title).toBe("Dúvida sobre oportunidade");

    const sent = await request(viewerApp.getHttpServer())
      .post(`/copilot/conversations/${conversationId}/messages`)
      .send({ content: "Qual o status da oportunidade X?" })
      .expect(201);
    expect(sent.body.runId).toBe("fake-run-id-doc18-fase1");

    // O turno do usuário foi persistido de verdade ANTES do disparo do agente — não depende
    // do fake ter "funcionado", é gravação direta do service.
    const messages = await getMigratorDb()
      .selectFrom("copilot_messages")
      .select(["role", "content"])
      .where("conversation_id", "=", conversationId)
      .execute();
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    expect(messages[0].content).toBe("Qual o status da oportunidade X?");
  });

  it("um usuário nunca vê a conversa de outro — 404 real, nunca vaza existência (achado de escopo de dono)", async () => {
    const created = await request(viewerApp.getHttpServer())
      .post("/copilot/conversations")
      .send({ title: "Conversa privada do viewer" })
      .expect(201);
    const conversationId = created.body.id as string;

    const getRes = await request(intruderApp.getHttpServer())
      .get(`/copilot/conversations/${conversationId}`)
      .expect(404);
    expect(getRes.body.message).toContain("não encontrada");

    const postRes = await request(intruderApp.getHttpServer())
      .post(`/copilot/conversations/${conversationId}/messages`)
      .send({ content: "tentando ler a conversa de outro usuário" })
      .expect(404);
    expect(postRes.body.message).toContain("não encontrada");
  });

  it("cota real de 12 mensagens/minuto: a 13ª recebe 429 de verdade (achado de segurança da Fase 20, ponta a ponta via HTTP)", async () => {
    // App própria: `CopilotRateLimitGuard` guarda o balde em memória por instância de módulo —
    // reaproveitar `viewerApp` herdaria o consumo já feito pelos testes anteriores e faria
    // este teste estourar a cota antes da 13ª mensagem, por acidente de ordem, não pela regra
    // que está sendo provada.
    const quotaOrg = await createSyntheticOrg("fase01-copilot-quota");
    const quotaViewer = await createSyntheticUser(quotaOrg, "quota@copilot.test", "member");
    const quotaApp = await bootAppAs(quotaViewer, quotaOrg);
    try {
      const created = await request(quotaApp.getHttpServer())
        .post("/copilot/conversations")
        .send({ title: "Conversa para estourar a cota" })
        .expect(201);
      const conversationId = created.body.id as string;

      for (let index = 0; index < 12; index += 1) {
        await request(quotaApp.getHttpServer())
          .post(`/copilot/conversations/${conversationId}/messages`)
          .send({ content: `mensagem ${index}` })
          .expect(201);
      }

      const blocked = await request(quotaApp.getHttpServer())
        .post(`/copilot/conversations/${conversationId}/messages`)
        .send({ content: "mensagem 13 — deveria ser recusada" })
        .expect(429);
      expect(blocked.body.message).toContain("mensagens ao copiloto");
    } finally {
      await quotaApp.close();
      await deleteSyntheticOrg(quotaOrg.id);
    }
  });
});
