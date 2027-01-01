import { randomBytes } from "node:crypto";
import type { ConfigService } from "@nestjs/config";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { SubscriptionService } from "../../src/modules/platform-operations/subscription.service.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * LOTE11/M2: a instalação fica presa à licença dela; quem troca a chave de propósito grava a chave
 * de novo e a amarração cai — nunca com bloqueio em vigor.
 */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

async function semear(blockMode: string | null) {
  await getMigratorDb().deleteFrom("platform_installation_status").execute();
  await getMigratorDb()
    .insertInto("platform_installation_status")
    .values({ id: "singleton", installation_id: "inst-antiga", block_mode: blockMode })
    .execute();
}
const instalacao = async () =>
  (
    await getMigratorDb()
      .selectFrom("platform_installation_status")
      .select("installation_id")
      .executeTakeFirstOrThrow()
  ).installation_id;

describe("LOTE11: gravar a chave do CMSaaS", () => {
  afterEach(async () => {
    await getMigratorDb().deleteFrom("platform_cmsaas_credential").execute();
    await getMigratorDb().deleteFrom("platform_installation_status").execute();
  });
  afterAll(async () => {
    await closeTestDbConnections();
  });

  const gravar = () =>
    new SubscriptionService(getAppDb(), {} as ConfigService).updateApiKey(
      { organizationId: "00000000-0000-0000-0000-000000000000", userId: "u" },
      "chave-nova-de-teste",
    );

  it("sem bloqueio, solta a amarração com a instalação anterior", async () => {
    await semear(null);
    await gravar();
    expect(await instalacao()).toBeNull();
  });

  it("com bloqueio em vigor, a amarração fica", async () => {
    await semear("full_lockout");
    await gravar();
    expect(await instalacao()).toBe("inst-antiga");
  });
});
