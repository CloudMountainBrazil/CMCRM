import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
} from "../helpers/test-db.js";
import { ReadAiWebhookController } from "../../src/modules/integrations/readai/read-ai-webhook.controller.js";
import { encryptSecret } from "../../src/modules/integrations/shared/token-crypto.js";
import { computeReadaiSignature } from "../../src/modules/integrations/readai/verify-readai-signature.js";

/**
 * Fase 7 do doc 14 — integração real (Postgres de teste, RLS real) do webhook do Read.ai.
 *
 * Achado real durante a suíte completa desta fase: a primeira versão do controller usava
 * `withScheduler()` para o UPSERT de `readai_meetings` (não só para resolver a organização).
 * `withScheduler()` só ativa as policies `_select_scheduler` — SELECT, não INSERT/UPDATE — então
 * a escrita real era rejeitada pela RLS normal (`organization_id = current_org_id()`, migration
 * 0058, nunca satisfeita fora de `withTenant()`) e o webhook nunca conseguia persistir nada. Só
 * um teste que bate no banco DE VERDADE (não mock de Kysely) pega esse tipo de bug — é
 * exatamente por isso que este arquivo existe além de `verify-readai-signature.spec.ts` (que só
 * testa a função HMAC isolada).
 */
describe("ReadAiWebhookController.receive — integração real (Postgres + RLS)", () => {
  let org: SyntheticOrg;
  const webhookToken = `test-token-${randomBytes(8).toString("hex")}`;
  const webhookSecretPlain = randomBytes(24).toString("hex");

  beforeAll(async () => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    org = await createSyntheticOrg("fase07-readai-webhook");
    await getMigratorDb()
      .insertInto("integration_settings")
      .values({
        organization_id: org.id,
        integration_key: "read_ai",
        enabled: true,
        config: JSON.stringify({ webhookToken }),
        secret_ciphertext: encryptSecret(JSON.stringify({ webhookSecret: webhookSecretPlain })),
        configured_at: new Date().toISOString(),
      })
      .execute();
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  function makeReply() {
    const state: { statusCode?: number; sent?: unknown } = {};
    const reply = {
      status(code: number) {
        state.statusCode = code;
        return reply;
      },
      send(payload?: unknown) {
        state.sent = payload;
        return reply;
      },
      header() {
        return reply;
      },
    };
    return { reply: reply as never, state };
  }

  function makeController() {
    const temporalMock = { startIngestWorkflow: vi.fn().mockResolvedValue(undefined) };
    const controller = new ReadAiWebhookController(getAppDb(), temporalMock as never);
    return { controller, temporalMock };
  }

  it("200 com assinatura correta: persiste a linha real em readai_meetings", async () => {
    const bodyObj = { meetingId: "ext-webhook-ok", summary: "Resumo real via webhook do Read.ai." };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const signature = computeReadaiSignature(webhookSecretPlain, rawBody.toString("utf8"));
    const request = {
      headers: { "x-readai-signature": signature },
      rawBody,
      body: bodyObj,
    } as never;

    const { controller, temporalMock } = makeController();
    const { reply, state } = makeReply();
    await controller.receive(webhookToken, request, reply);

    expect(state.statusCode).toBe(200);
    expect(temporalMock.startIngestWorkflow).toHaveBeenCalledTimes(1);

    const row = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select(["external_meeting_id as externalMeetingId", "summary", "status"])
        .where("external_meeting_id", "=", "ext-webhook-ok")
        .executeTakeFirst(),
    );
    expect(row?.externalMeetingId).toBe("ext-webhook-ok");
    expect(row?.summary).toBe("Resumo real via webhook do Read.ai.");
    expect(row?.status).toBe("nao_associada");
  });

  it("Fase 10 (D34): persiste calendarEventId do payload em calendar_event_id — antes era descartado", async () => {
    const bodyObj = {
      meetingId: "ext-webhook-com-calendario",
      summary: "Reunião com evento de calendário associado.",
      calendarEventId: "google-cal-evt-abc123",
    };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const signature = computeReadaiSignature(webhookSecretPlain, rawBody.toString("utf8"));
    const request = {
      headers: { "x-readai-signature": signature },
      rawBody,
      body: bodyObj,
    } as never;

    const { controller } = makeController();
    const { reply, state } = makeReply();
    await controller.receive(webhookToken, request, reply);
    expect(state.statusCode).toBe(200);

    const row = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select(["calendar_event_id as calendarEventId"])
        .where("external_meeting_id", "=", "ext-webhook-com-calendario")
        .executeTakeFirst(),
    );
    expect(row?.calendarEventId).toBe("google-cal-evt-abc123");
  });

  it("reentrega do mesmo evento (mesmo meetingId) atualiza a linha em vez de duplicar (idempotência real)", async () => {
    const externalId = "ext-webhook-reentrega";
    const { controller } = makeController();

    for (const summary of ["v1", "v2"]) {
      const bodyObj = { meetingId: externalId, summary };
      const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
      const signature = computeReadaiSignature(webhookSecretPlain, rawBody.toString("utf8"));
      const request = {
        headers: { "x-readai-signature": signature },
        rawBody,
        body: bodyObj,
      } as never;
      const { reply, state } = makeReply();
      await controller.receive(webhookToken, request, reply);
      expect(state.statusCode).toBe(200);
    }

    const rows = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select(["id", "summary"])
        .where("external_meeting_id", "=", externalId)
        .execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toBe("v2");
  });

  it("401 sem header de assinatura", async () => {
    const bodyObj = { meetingId: "ext-webhook-sem-assinatura" };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const request = { headers: {}, rawBody, body: bodyObj } as never;
    const { controller } = makeController();
    const { reply, state } = makeReply();
    await controller.receive(webhookToken, request, reply);
    expect(state.statusCode).toBe(401);
  });

  it("401 com assinatura errada", async () => {
    const bodyObj = { meetingId: "ext-webhook-assinatura-errada" };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const wrongSignature = computeReadaiSignature(
      randomBytes(24).toString("hex"),
      rawBody.toString("utf8"),
    );
    const request = {
      headers: { "x-readai-signature": wrongSignature },
      rawBody,
      body: bodyObj,
    } as never;
    const { controller } = makeController();
    const { reply, state } = makeReply();
    await controller.receive(webhookToken, request, reply);
    expect(state.statusCode).toBe(401);

    const row = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select(["id"])
        .where("external_meeting_id", "=", "ext-webhook-assinatura-errada")
        .executeTakeFirst(),
    );
    expect(row).toBeUndefined();
  });

  it("404 para token não reconhecido (nunca 401 — não revela se o token já existiu)", async () => {
    const bodyObj = { meetingId: "ext-webhook-token-invalido" };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const signature = computeReadaiSignature(webhookSecretPlain, rawBody.toString("utf8"));
    const request = {
      headers: { "x-readai-signature": signature },
      rawBody,
      body: bodyObj,
    } as never;
    const { controller } = makeController();
    const { reply, state } = makeReply();
    await controller.receive("token-que-nunca-existiu", request, reply);
    expect(state.statusCode).toBe(404);
  });
});
