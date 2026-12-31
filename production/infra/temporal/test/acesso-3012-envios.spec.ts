import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { createDb, createPool, withTenant, type Database } from "db";
import { encryptSecret } from "integrations-security";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SmtpDeCaptura } from "../../../apps/api/test/helpers/smtp-de-captura.js";

/** R1-05: com o servidor só-SMTP gravado pela tela, o resumo diário e a automação chegam. */
config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/db/.env.test"),
  quiet: true,
});
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

vi.mock("integrations-security", async (original) => ({
  ...(await original<typeof import("integrations-security")>()),
  resolvePublicHost: vi.fn(async (host: string) => host),
}));

const { finalizeDigestForUserActivity } = await import("../src/activities.js");
const { executeEnviarEmail } = await import("../src/automations/actions.js");

const smtp = new SmtpDeCaptura();
const organizationId = randomUUID();
let migrador: Kysely<Database>;
let app: Kysely<Database>;
let userId: string;

beforeAll(async () => {
  await smtp.ligar();
  migrador = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  await migrador
    .insertInto("organizations")
    .values({ id: organizationId, name: "envios (teste)", slug: `envios-${organizationId.slice(0, 8)}` })
    .execute();
  userId = (
    await migrador
      .insertInto("users")
      .values({ organization_id: organizationId, email: "vendedor@envios.test", name: "Vendedor", role: "member" })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  await migrador
    .insertInto("integration_custom_email_connections")
    .values({
      id: randomUUID(),
      organization_id: organizationId,
      user_id: null,
      imap_host: null,
      imap_port: null,
      smtp_host: "127.0.0.1",
      smtp_port: smtp.porta,
      smtp_use_tls: false,
      username: "avisos@envios.test",
      password_encrypted: encryptSecret("qualquer"),
      status: "conectado",
    })
    .execute();
});

afterAll(async () => {
  await migrador.deleteFrom("organizations").where("id", "=", organizationId).execute();
  await migrador.destroy();
  await app.destroy();
  await smtp.desligar();
});

describe("envios da organização chegam à caixa de captura", () => {
  it("resumo diário", async () => {
    await migrador
      .insertInto("daily_briefings")
      .values({
        organization_id: organizationId,
        user_id: userId,
        // O resumo é do dia da organização, não do dia em UTC.
        briefing_date: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()),
        lines: JSON.stringify(["- prioridade"]),
        status: "concluido",
      })
      .execute();
    await migrador
      .insertInto("today_digest_preferences")
      .values({ organization_id: organizationId, user_id: userId, digest_enabled: true, digest_channel: "email" })
      .execute();
    const r = await finalizeDigestForUserActivity({ runId: null, organizationId, userId });
    expect(r).toEqual({ sent: true, reason: "enviado" });
    expect(smtp.mensagens.at(-1)?.para).toEqual(["vendedor@envios.test"]);
  });

  it("automação", async () => {
    await withTenant(app, { organizationId }, (trx) =>
      executeEnviarEmail(trx, { to: "cliente@envios.test", subject: "Aviso", body: "Texto da regra" }),
    );
    expect(smtp.mensagens.at(-1)?.para).toEqual(["cliente@envios.test"]);
  });

  it("servidor sem STARTTLS: mensagem clara, e nem senha nem mensagem saem em claro", async () => {
    smtp.semProtecao = true;
    smtp.emClaro.length = 0;
    const antes = smtp.mensagens.length;
    try {
      await expect(
        withTenant(app, { organizationId }, (trx) =>
          executeEnviarEmail(trx, { to: "cliente@envios.test", subject: "Aviso", body: "Texto" }),
        ),
      ).rejects.toThrow("não oferece conexão protegida");
    } finally {
      smtp.semProtecao = false;
    }
    expect(smtp.mensagens).toHaveLength(antes);
    expect(smtp.emClaro).not.toContain("AUTH");
    expect(smtp.emClaro).not.toContain("MAIL");
  });
});
