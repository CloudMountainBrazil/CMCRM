import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigModule } from "@nestjs/config";
import { EventEmitter2, EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { firstValueFrom } from "rxjs";
import { take, timeout } from "rxjs/operators";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OpportunityMessagingModule } from "../../src/modules/opportunity-messaging/opportunity-messaging.module.js";
import { OpportunityMessagingService } from "../../src/modules/opportunity-messaging/opportunity-messaging.service.js";
import { OpportunityMessagingTemporalClientService } from "../../src/modules/opportunity-messaging/opportunity-messaging-temporal-client.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import {
  criarDemandaEntregue,
  desligarParComCmpcp,
  ligarParComCmpcp,
} from "../helpers/r10-cmpcp.js";
import { putObject } from "../../src/modules/documents/storage/filesystem-storage.js";

/**
 * Módulo `opportunity-messaging` (949 linhas, 4 arquivos, o maior dos cinco) sem nenhuma
 * cobertura até esta suíte — ordem do dono de 19/09/2026. Mensageria interna Comercial↔PreSales,
 * thread por oportunidade (migration 0081).
 *
 * `POST .../messages` é multipart (`readUploads`, `@fastify/multipart`), e o plugin só é
 * registrado em `main.ts`, nunca no módulo em si — subir a rota via Supertest sem bootstrapar o
 * processo inteiro quebraria em `request.files()` (mesmo obstáculo já documentado em
 * `documents-path-traversal.spec.ts`, que por isso chama o SERVIÇO direto no upload). Aqui as
 * duas rotas GET (sem multipart) sobem via Supertest de verdade; envio de mensagem, anexo,
 * mensageria do lado PreSales, SSE e o alimentador do Meu Dia — que não têm handler HTTP
 * dependente de multipart, ou não têm rota HTTP nenhuma — são exercitados chamando
 * `OpportunityMessagingService` direto, obtido do MESMO app já inicializado (`app.get(...)`).
 * `OpportunityMessagingTemporalClientService` é substituído por um fake: o disparo real do scan
 * ClamAV via Temporal está fora do escopo deste módulo (cobertura própria seria do worker).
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

const fakeTemporal = { startDelivery: async () => undefined, tentativaDoEnvio: async () => null };

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      OpportunityMessagingModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .overrideProvider(OpportunityMessagingTemporalClientService)
    .useValue(fakeTemporal)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("opportunity-messaging: mensageria real Comercial↔PreSales, anexo e isolamento (Supertest + serviço)", () => {
  let org: SyntheticOrg;
  let otherOrg: SyntheticOrg;
  let comercial: SyntheticUser;
  let app: NestFastifyApplication;
  let otherApp: NestFastifyApplication;
  let storageRoot: string;

  const demandas = new Map<string, string>();

  beforeAll(async () => {
    await ligarParComCmpcp();
    org = await createSyntheticOrg("fase-opp-messaging");
    otherOrg = await createSyntheticOrg("fase-opp-messaging-other");
    comercial = await createSyntheticUser(org, "comercial@opp-messaging.test", "member");
    const otherAdmin = await createSyntheticUser(
      otherOrg,
      "admin@opp-messaging-other.test",
      "org_admin",
    );
    app = await bootAppAs(comercial, org);
    otherApp = await bootAppAs(otherAdmin, otherOrg);

    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-opp-messaging-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;
  });

  afterAll(async () => {
    await desligarParComCmpcp();
    await app.close();
    await otherApp.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(otherOrg.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  /** Uma oportunidade nova por teste — cada `it` precisa da própria thread, sem herdar estado do anterior. */
  async function novaOportunidade(name: string): Promise<string> {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Empresa ${name}`);
    const id = await createSyntheticOpportunity(org, companyId, pipelineStage, name);
    // CRM-B: o executivo (perfil padrão do membro sintético) só enxerga o que é dele.
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: comercial.id })
      .where("id", "=", id)
      .execute();
    demandas.set(id, (await criarDemandaEntregue(org.id, id)).id);
    return id;
  }

  const enviar = (opportunityId: string, body: string) =>
    app
      .get(OpportunityMessagingService)
      .sendComercialMessage(tenantOf(org, comercial), comercial.email, opportunityId, {
        body,
        demandId: demandas.get(opportunityId),
        messageId: randomUUID(),
      });

  /** O CMPCP substituído entrega uma mensagem, na demanda da oportunidade. */
  const doCmpcp = (opportunityId: string, autor: string, body: string) =>
    withTenant(getAppDb(), tenantOf(org), (trx) =>
      app.get(OpportunityMessagingService).recordFromPresales(trx, {
        organizationId: org.id,
        opportunityId,
        demandId: demandas.get(opportunityId)!,
        messageId: randomUUID(),
        authorId: "usr_1",
        senderDisplayName: autor,
        body,
      }),
    );

  // ─── getMessages (GET, HTTP real) ──────────────────────────────────────────────────────────

  it("getMessages: oportunidade sem thread ainda retorna id null e lista vazia (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp sem thread");
    const res = await request(app.getHttpServer())
      .get(`/opportunity-messaging/opportunities/${opportunityId}/messages`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(res.body).toEqual({
      id: null,
      opportunityId,
      lastMessageAt: null,
      lastMessagePreview: null,
      awaitingComercialResponse: false,
      envio: expect.objectContaining({ disponivel: true, motivo: null }),
      messages: [],
    });
  });

  it("getMessages: depois de uma mensagem, thread real em ordem cronológica com o remetente certo", async () => {
    const opportunityId = await novaOportunidade("Opp com thread");
    await enviar(opportunityId, "Olá, tudo bem com a proposta?");

    const res = await request(app.getHttpServer())
      .get(`/opportunity-messaging/opportunities/${opportunityId}/messages`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(res.body.id).not.toBeNull();
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0].senderSide).toBe("comercial");
    expect(res.body.messages[0].senderDisplayName).toBe(comercial.email);
    expect(res.body.messages[0].body).toBe("Olá, tudo bem com a proposta?");
    expect(res.body.messages[0].attachments).toEqual([]);
  });

  it("getMessages: oportunidade de outro tenant é 404 real, mensagem do serviço, nunca vaza existência (isolamento)", async () => {
    const opportunityId = await novaOportunidade("Opp só da org A");
    const res = await request(otherApp.getHttpServer())
      .get(`/opportunity-messaging/opportunities/${opportunityId}/messages`)
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(res.body.message).toMatch(/oportunidade não encontrada/);
  });

  // ─── sendComercialMessage (serviço direto — a rota é multipart) ───────────────────────────

  it("sendComercialMessage: mensagem vazia (sem texto) é recusada com a mensagem real do serviço (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp mensagem vazia");
    const service = app.get(OpportunityMessagingService);
    await expect(
      service.sendComercialMessage(tenantOf(org, comercial), comercial.email, opportunityId, {}),
    ).rejects.toThrow(/Escreva o texto da mensagem/);
  });

  it("sendComercialMessage: texto longo é resumido em 140 caracteres com reticências no preview da thread", async () => {
    const opportunityId = await novaOportunidade("Opp preview longo");
    const service = app.get(OpportunityMessagingService);
    const corpo = "x".repeat(200);
    await enviar(opportunityId, corpo);

    const threads = await service.listThreads(tenantOf(org, comercial), comercial.email);
    const thread = threads.find((t) => t.opportunityId === opportunityId);
    expect(thread?.lastMessagePreview).toBe(`${"x".repeat(140)}…`);
  });

  // ─── recordFromPresales (sem rota HTTP própria — chamado por PresalesInboundService dentro
  // da mesma transação da idempotência dele; aqui a transação é aberta só para o teste) ──────

  it("recordFromPresales: mensagem do CMPCP marca a thread aguardando resposta do Comercial", async () => {
    const opportunityId = await novaOportunidade("Opp presales manda");
    await doCmpcp(opportunityId, "Pré-vendas Ana", "o cliente pediu desconto");

    const thread = await app
      .get(OpportunityMessagingService)
      .getMessages(tenantOf(org, comercial), comercial.email, opportunityId);
    expect(thread.awaitingComercialResponse).toBe(true);
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0].senderSide).toBe("presales");
    expect(thread.messages[0].senderUserId).toBeNull();
    expect(thread.messages[0].senderDisplayName).toBe("Pré-vendas Ana");
    expect(thread.messages[0].body).toBe("o cliente pediu desconto");
  });

  // ─── notifyMessageCreated (sem rota HTTP própria — ponte worker→push chamada pelo controller
  // interno; aqui o efeito colateral — o sinal emitido — é o que se prova) ───────────────────

  it("notifyMessageCreated: emite o mesmo sinal de push que sendComercialMessage emite", async () => {
    const opportunityId = await novaOportunidade("Opp notify");
    const service = app.get(OpportunityMessagingService);
    const eventos = app.get(EventEmitter2);

    const recebido = new Promise((resolve) => {
      eventos.once("opportunity.message.created", resolve);
    });
    service.notifyMessageCreated(org.id, opportunityId);

    await expect(recebido).resolves.toEqual({ organizationId: org.id, opportunityId });
  });

  // ─── getAttachmentContent (GET, HTTP real) ────────────────────────────────────────────────

  /** Anexo do histórico (arquivo não vai mais pela mensagem, mas o que existe continua lá). */
  async function enviarComAnexo(opportunityId: string, conteudo: string) {
    const mensagem = await enviar(opportunityId, "mensagem com anexo antigo");
    const storageKey = `opportunity-messages/${mensagem.id}`;
    await putObject(storageRoot, {
      organizationId: org.id,
      key: storageKey,
      data: Buffer.from(conteudo),
      declaredMimeType: "application/pdf",
    });
    const anexo = await getMigratorDb()
      .insertInto("opportunity_message_attachments")
      .values({
        organization_id: org.id,
        message_id: mensagem.id,
        file_name: "anexo.pdf",
        storage_key: storageKey,
        declared_mime_type: "text/plain",
        detected_mime_type: "text/plain",
        size_bytes: Buffer.byteLength(conteudo),
        status: "processando",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { id: mensagem.id, attachments: [anexo] };
  }

  it("getAttachmentContent: anexo 'limpo' baixa o conteúdo real gravado em disco (caminho feliz)", async () => {
    const opportunityId = await novaOportunidade("Opp anexo limpo");
    const created = await enviarComAnexo(opportunityId, "conteudo real do anexo limpo");
    const attachmentId = created.attachments[0].id;
    await getMigratorDb()
      .updateTable("opportunity_message_attachments")
      .set({ status: "limpo", scan_verdict: "limpo" })
      .where("id", "=", attachmentId)
      .execute();

    const res = await request(app.getHttpServer())
      .get(`/opportunity-messaging/messages/${created.id}/attachments/${attachmentId}`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(res.text).toBe("conteudo real do anexo limpo");
    expect(res.headers["content-disposition"]).toContain("anexo.pdf");
  });

  it("getAttachmentContent: anexo ainda em 'processando' é bloqueado com a mensagem real (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp anexo processando");
    const created = await enviarComAnexo(opportunityId, "ainda escaneando");
    const res = await request(app.getHttpServer())
      .get(`/opportunity-messaging/messages/${created.id}/attachments/${created.attachments[0].id}`)
      .set("Authorization", "Bearer fake-token")
      .expect(400);
    expect(res.body.message).toMatch(/anexo ainda em verificação de segurança/);
  });

  it("getAttachmentContent: anexo 'infectado' é bloqueado com o motivo real do scan (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp anexo infectado");
    const created = await enviarComAnexo(opportunityId, "conteudo malicioso simulado");
    await getMigratorDb()
      .updateTable("opportunity_message_attachments")
      .set({ status: "infectado", error_message: "EICAR-Test-Signature" })
      .where("id", "=", created.attachments[0].id)
      .execute();

    const res = await request(app.getHttpServer())
      .get(`/opportunity-messaging/messages/${created.id}/attachments/${created.attachments[0].id}`)
      .set("Authorization", "Bearer fake-token")
      .expect(400);
    expect(res.body.message).toBe("anexo bloqueado — EICAR-Test-Signature.");
  });

  it("getAttachmentContent: mensagem ou anexo inexistentes são 404 reais, cada um com a mensagem certa", async () => {
    const opportunityId = await novaOportunidade("Opp anexo inexistente");
    const created = await enviarComAnexo(opportunityId, "existe só a mensagem");

    const semMensagem = await request(app.getHttpServer())
      .get(
        "/opportunity-messaging/messages/00000000-0000-0000-0000-000000000000/attachments/00000000-0000-0000-0000-000000000000",
      )
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(semMensagem.body.message).toMatch(/mensagem não encontrada/);

    const semAnexo = await request(app.getHttpServer())
      .get(
        `/opportunity-messaging/messages/${created.id}/attachments/00000000-0000-0000-0000-000000000000`,
      )
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(semAnexo.body.message).toMatch(/anexo não encontrado/);
  });

  it("getAttachmentContent: anexo de outro tenant é 404 real, nunca serve o conteúdo (isolamento)", async () => {
    const opportunityId = await novaOportunidade("Opp anexo de outra org");
    const created = await enviarComAnexo(opportunityId, "conteudo exclusivo da org A");

    const res = await request(otherApp.getHttpServer())
      .get(`/opportunity-messaging/messages/${created.id}/attachments/${created.attachments[0].id}`)
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(res.body.message).toMatch(/mensagem não encontrada/);
  });

  // ─── streamOpportunity (SSE — sem cliente HTTP de streaming no Supertest desta suíte;
  // exercitado chamando o serviço direto e observando o Observable real) ────────────────────

  it("streamOpportunity: emite só o sinal desta oportunidade, ignora sinal de outra (isolamento do filtro)", async () => {
    const opportunityId = await novaOportunidade("Opp stream alvo");
    const outraOpportunityId = await novaOportunidade("Opp stream outra");
    const service = app.get(OpportunityMessagingService);
    const eventos = app.get(EventEmitter2);

    const sinais = await service.streamOpportunity(
      tenantOf(org, comercial),
      comercial.email,
      opportunityId,
    );
    const primeiro = firstValueFrom(sinais.pipe(take(1), timeout(2000)));

    // sinal de OUTRA oportunidade não deveria chegar — emitido antes do que importa, de propósito.
    eventos.emit("opportunity.message.created", {
      organizationId: org.id,
      opportunityId: outraOpportunityId,
    });
    eventos.emit("opportunity.message.created", { organizationId: org.id, opportunityId });

    const recebido = await primeiro;
    expect(recebido.data).toEqual({ organizationId: org.id, opportunityId });
  });

  it("streamOpportunity: oportunidade fora do alcance do viewer é 404 real (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp stream negada");
    const service = app.get(OpportunityMessagingService);
    await expect(
      service.streamOpportunity(
        tenantOf(otherOrg),
        "admin@opp-messaging-other.test",
        opportunityId,
      ),
    ).rejects.toThrow(/oportunidade não encontrada/);
  });

  // ─── listPendingForToday (sem rota HTTP própria — alimenta TodayOverviewService) ──────────

  it("listPendingForToday: thread aguardando o Comercial aparece; some depois que o Comercial responde", async () => {
    const opportunityId = await novaOportunidade("Opp meu dia");
    const service = app.get(OpportunityMessagingService);
    await doCmpcp(opportunityId, "Pré-vendas Carla", "aguardando retorno do comercial");

    const pendentesAntes = await service.listPendingForToday(
      tenantOf(org, comercial),
      comercial.email,
    );
    expect(pendentesAntes.some((t) => t.opportunityId === opportunityId)).toBe(true);

    await enviar(opportunityId, "Já te retorno");

    const pendentesDepois = await service.listPendingForToday(
      tenantOf(org, comercial),
      comercial.email,
    );
    expect(pendentesDepois.some((t) => t.opportunityId === opportunityId)).toBe(false);
  });

  it("listPendingForToday: sem nenhuma thread aguardando resposta, lista vazia (borda)", async () => {
    const opportunityId = await novaOportunidade("Opp meu dia sem pendencia");
    const service = app.get(OpportunityMessagingService);
    await enviar(opportunityId, "mensagem que não gera pendência (comercial fala primeiro)");

    const pendentes = await service.listPendingForToday(tenantOf(org, comercial), comercial.email);
    expect(pendentes.some((t) => t.opportunityId === opportunityId)).toBe(false);
  });

  // ─── listThreads (GET, HTTP real) ─────────────────────────────────────────────────────────

  it("listThreads: inclui TODAS as threads com atividade, pendentes ou não, mais recente primeiro", async () => {
    const pendenteId = await novaOportunidade("Opp inbox pendente");
    const respondidaId = await novaOportunidade("Opp inbox respondida");
    await doCmpcp(pendenteId, "Pré-vendas Duda", "mensagem 1");
    await enviar(respondidaId, "mensagem 2, mais recente");

    const res = await request(app.getHttpServer())
      .get("/opportunity-messaging/threads")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const ids = res.body.map((t: { opportunityId: string }) => t.opportunityId);
    expect(ids).toContain(pendenteId);
    expect(ids).toContain(respondidaId);
    // mais recente primeiro: a última enviada (respondidaId) vem antes da mais antiga.
    expect(ids.indexOf(respondidaId)).toBeLessThan(ids.indexOf(pendenteId));
    const pendenteThread = res.body.find(
      (t: { opportunityId: string }) => t.opportunityId === pendenteId,
    );
    expect(pendenteThread.awaitingComercialResponse).toBe(true);
  });

  it("listThreads: da outra organização nunca aparece na inbox desta (isolamento)", async () => {
    const opportunityId = await novaOportunidade("Opp inbox isolamento");
    await enviar(opportunityId, "mensagem exclusiva da org A");

    const res = await request(otherApp.getHttpServer())
      .get("/opportunity-messaging/threads")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(res.body.some((t: { opportunityId: string }) => t.opportunityId === opportunityId)).toBe(
      false,
    );
  });
});
