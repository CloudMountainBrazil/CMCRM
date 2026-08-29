import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";

/**
 * Doc 18 Fase 3, item 1 (Alto §4.1 #1): `finalizeDigestForUserActivity` (activities.ts) tinha
 * retry real do Temporal (`workflows.ts`, `maximumAttempts: 2`) sem guarda de idempotência --
 * ao contrário do padrão já usado por `runAiAgentActivity` no mesmo arquivo (checa
 * `ai_runs.status` antes de refazer o efeito). Um retry depois que a activity JÁ persistiu
 * `last_digest_sent_at` (ex.: worker reiniciado/crashou depois do envio real mas antes -- ou
 * logo depois -- de confirmar a conclusão ao Temporal, ver `feedback_aegis_vm_ia_ops_oom_freeze`)
 * reenviava e-mail/WhatsApp DUPLICADO ao cliente real. Este teste prova o cenário de
 * crash/retry de verdade: chama a activity real duas vezes com o MESMO input (é exatamente o
 * que o Temporal faz ao reexecutar uma activity retryable do zero) e prova que o envio real
 * (mockado) só acontece na primeira chamada -- mesmo padrão de garantia que
 * `runAiAgentActivity` já tem, sem mecanismo novo.
 *
 * Mesmo padrão de banco real de `daily-digest-sweep.spec.ts` (porta 5546, org/user sintéticos
 * por teste). `sendDigestEmail` é mockado porque é o envio REAL (SMTP) -- o que este teste
 * prova é que a activity não o CHAMA de novo, não o comportamento interno dele. O canal
 * WhatsApp foi descontinuado (integração WhatsApp Cloud API removida) -- o antigo teste
 * "canal whatsapp" foi removido daqui, não deixado apontando para um mock de arquivo
 * inexistente.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(":5546/")) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

const sendDigestEmailMock = vi.fn(async () => ({ messageId: "fake-email-message-id" }));

vi.mock("../src/integrations/digest-email.js", () => ({
  sendDigestEmail: (...args: unknown[]) => sendDigestEmailMock(...args),
}));

const { finalizeDigestForUserActivity } = await import("../src/activities.js");

let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  sendDigestEmailMock.mockClear();
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
});

async function seedOrgWithUser(
  namePrefix: string,
  phone?: string,
): Promise<{ orgId: string; userId: string }> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste digest idempotencia)`, slug })
    .execute();
  const user = await migratorDb
    .insertInto("users")
    .values({
      organization_id: orgId,
      email: `user@${slug}.test`,
      name: "Usuário de teste",
      role: "org_admin",
      phone: phone ?? null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  createdOrgIds.push(orgId);
  return { orgId, userId: user.id };
}

async function seedOrgEmailConnection(orgId: string): Promise<void> {
  await migratorDb
    .insertInto("integration_custom_email_connections")
    .values({
      organization_id: orgId,
      user_id: null,
      imap_host: "imap.exemplo.com",
      imap_port: 993,
      smtp_host: "smtp.exemplo.com",
      smtp_port: 465,
      username: "digest@exemplo.com",
      // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- fixture de teste, nunca uma senha real
      password_encrypted: "cifrado-fake-de-teste",
      status: "conectado",
    })
    .execute();
}

async function seedTodayBriefing(orgId: string, userId: string): Promise<void> {
  await migratorDb
    .insertInto("daily_briefings")
    .values({
      organization_id: orgId,
      user_id: userId,
      briefing_date: new Date().toISOString().slice(0, 10),
      lines: JSON.stringify(["- prioridade", "- risco", "- ação"]),
      status: "concluido",
    })
    .execute();
}

describe("finalizeDigestForUserActivity — idempotência real de retry do Temporal (doc 18 Fase 3, item 1)", () => {
  it("canal email: retry com o MESMO input depois de já ter enviado não reenvia — mesma activity chamada 2x, como o Temporal faz ao reexecutar do zero", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase3-digest-idem-email");
    await seedOrgEmailConnection(orgId);
    await seedTodayBriefing(orgId, userId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({ organization_id: orgId, user_id: userId, digest_enabled: true, digest_channel: "email" })
      .execute();

    const input = { runId: null, organizationId: orgId, userId };

    const first = await finalizeDigestForUserActivity(input);
    expect(first).toEqual({ sent: true, reason: "enviado" });
    expect(sendDigestEmailMock).toHaveBeenCalledTimes(1);

    // Simula o retry real do Temporal: a MESMA activity é reexecutada do zero (proxyActivities
    // com maximumAttempts: 2 em workflows.ts) — sem guarda, isso chamaria sendDigestEmail de
    // novo com o cliente real já notificado uma vez.
    const retry = await finalizeDigestForUserActivity(input);
    expect(retry).toEqual({ sent: true, reason: "ja_enviado_hoje" });
    expect(sendDigestEmailMock).toHaveBeenCalledTimes(1); // continua 1 — não reenviou

    const prefs = await migratorDb
      .selectFrom("today_digest_preferences")
      .select(["last_digest_sent_at as lastDigestSentAt"])
      .where("user_id", "=", userId)
      .executeTakeFirstOrThrow();
    expect(prefs.lastDigestSentAt).not.toBeNull();
  });

  it("canal whatsapp (valor antigo, descontinuado): falha real e não-retentável, nunca silêncio nem sucesso fingido", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase3-digest-idem-whatsapp", "+5511999990000");
    await seedTodayBriefing(orgId, userId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({ organization_id: orgId, user_id: userId, digest_enabled: true, digest_channel: "whatsapp" })
      .execute();

    const input = { runId: null, organizationId: orgId, userId };

    // A integração WhatsApp Cloud API foi descontinuada — `DIGEST_CHANNELS` só aceita "email"
    // desde então e a migration 0082 converte toda preferência antiga para "email". Uma linha
    // que ainda assim chegue aqui com "whatsapp" (fixture direta no banco, como este teste)
    // prova que a activity falha de forma real e visível, em vez de enviar por um canal morto
    // ou fingir sucesso em silêncio.
    await expect(finalizeDigestForUserActivity(input)).rejects.toThrow(
      /whatsapp' foi descontinuado/,
    );
  });

  it("já enviado hoje por uma execução anterior (marcador pré-existente no banco): nem tenta enviar", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase3-digest-idem-preexisting");
    await seedOrgEmailConnection(orgId);
    await seedTodayBriefing(orgId, userId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
        last_digest_sent_at: new Date().toISOString(),
      })
      .execute();

    const result = await finalizeDigestForUserActivity({ runId: null, organizationId: orgId, userId });
    expect(result).toEqual({ sent: true, reason: "ja_enviado_hoje" });
    expect(sendDigestEmailMock).not.toHaveBeenCalled();
  });

  it("último envio foi ONTEM: guarda de 'já enviado hoje' não bloqueia o envio de hoje (não é falso-positivo)", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase3-digest-idem-yesterday");
    await seedOrgEmailConnection(orgId);
    await seedTodayBriefing(orgId, userId);
    const yesterday = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
        last_digest_sent_at: yesterday,
      })
      .execute();

    const result = await finalizeDigestForUserActivity({ runId: null, organizationId: orgId, userId });
    expect(result).toEqual({ sent: true, reason: "enviado" });
    expect(sendDigestEmailMock).toHaveBeenCalledTimes(1);
  });
});
