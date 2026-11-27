import { beforeEach, describe, expect, it, vi } from "vitest";

const withScheduler = vi.fn();
vi.mock("db", () => ({ withScheduler: (...args: unknown[]) => withScheduler(...args) }));
vi.mock("integrations-security", () => ({ decryptSecret: vi.fn() }));
vi.mock("../../src/modules/integrations/google/verify-push-token.js", () => ({
  verifyGooglePushToken: vi.fn(async () => ({ valid: true })),
}));

import { IntegrationsWebhookController } from "../../src/modules/integrations/integrations-webhook.controller.js";

function envio(data: string | undefined) {
  const reply = { status: vi.fn().mockReturnThis(), send: vi.fn() };
  const temporal = { startIngestGoogleNotificationWorkflow: vi.fn() };
  const controller = new IntegrationsWebhookController({} as never, temporal as never);
  const logWarn = vi
    .spyOn((controller as unknown as { logger: { warn: () => void } }).logger, "warn")
    .mockImplementation(() => {});
  const request = {
    headers: { authorization: "Bearer x" },
    body: { message: { data, messageId: "m1" } },
  };
  return { controller, reply, temporal, logWarn, request };
}
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

describe("POST integrations/google/pubsub: corpo do Pub/Sub", () => {
  beforeEach(() => {
    process.env.GOOGLE_PUBSUB_PUSH_AUDIENCE = "aud";
    withScheduler.mockReset();
  });

  it("data que não é JSON: responde 200 (encerra a reentrega), loga sem o conteúdo, não consulta o banco", async () => {
    const t = envio(b64("{segredo-do-usuario nao-json"));
    await t.controller.googlePubsub(t.request as never, t.reply as never);
    expect(t.reply.status).toHaveBeenCalledWith(200);
    expect(withScheduler).not.toHaveBeenCalled();
    expect(t.temporal.startIngestGoogleNotificationWorkflow).not.toHaveBeenCalled();
    const logado = JSON.stringify(t.logWarn.mock.calls);
    expect(logado).toContain("malformado");
    expect(logado).not.toContain("segredo-do-usuario");
  });

  it("JSON `null` ou sem emailAddress: 200 sem consultar o banco", async () => {
    for (const corpo of ["null", "{}", '{"emailAddress":42}']) {
      const t = envio(b64(corpo));
      await t.controller.googlePubsub(t.request as never, t.reply as never);
      expect(t.reply.status).toHaveBeenCalledWith(200);
    }
    expect(withScheduler).not.toHaveBeenCalled();
  });

  it("corpo válido continua disparando o workflow da conexão", async () => {
    withScheduler.mockResolvedValue({ id: "c1", organization_id: "o1" });
    const t = envio(b64('{"emailAddress":"a@x.com","historyId":"1"}'));
    await t.controller.googlePubsub(t.request as never, t.reply as never);
    expect(t.temporal.startIngestGoogleNotificationWorkflow).toHaveBeenCalledWith({
      organizationId: "o1",
      connectionId: "c1",
    });
    expect(t.reply.status).toHaveBeenCalledWith(200);
  });
});
