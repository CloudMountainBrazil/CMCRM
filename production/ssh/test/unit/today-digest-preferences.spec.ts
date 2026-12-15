import { afterAll, describe, expect, it } from "vitest";
import { TodayPreferencesService } from "../../src/modules/today/today-preferences.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — preferência de digest proativo (`today_digest_preferences`, migration 0062).
 * Cobre a regra real de "degradar com elegância": recusa (400) ligar um canal que a
 * organização não tem configurado, e a disponibilidade real reflete a conexão de e-mail
 * compartilhada (não uma pessoal) — mesma checagem que o worker faria antes de tentar enviar.
 */
describe("TodayPreferencesService — digest proativo (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("sem conexão de e-mail da organização: disponibilidade falsa e save recusa ligar por e-mail", async () => {
    const org = await createSyntheticOrg("fase07-digest-no-email");
    const user = await createSyntheticUser(org, "user@fase07-digest-no-email.test");
    const service = new TodayPreferencesService(getAppDb());

    const availability = await service.getChannelAvailability(tenantOf(org, user));
    expect(availability.email).toBe(false);

    await expect(
      service.saveDigestPreferences(tenantOf(org, user), user.id, true, "email"),
    ).rejects.toMatchObject({ status: 400 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("com conexão de e-mail COMPARTILHADA (user_id null, status conectado): liga o digest por e-mail", async () => {
    const org = await createSyntheticOrg("fase07-digest-email-ok");
    const user = await createSyntheticUser(org, "user@fase07-digest-email-ok.test");
    await getMigratorDb()
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: org.id,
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

    const service = new TodayPreferencesService(getAppDb());
    const availability = await service.getChannelAvailability(tenantOf(org, user));
    expect(availability.email).toBe(true);

    const saved = await service.saveDigestPreferences(tenantOf(org, user), user.id, true, "email");
    expect(saved).toEqual({ digestEnabled: true, digestChannel: "email" });

    const read = await service.getDigestPreferences(tenantOf(org, user), user.id);
    expect(read).toEqual({ digestEnabled: true, digestChannel: "email" });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("uma conexão PESSOAL (user_id preenchido) não conta como disponibilidade da organização", async () => {
    const org = await createSyntheticOrg("fase07-digest-personal-only");
    const user = await createSyntheticUser(org, "user@fase07-digest-personal-only.test");
    await getMigratorDb()
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: org.id,
        user_id: user.id,
        imap_host: "imap.pessoal.com",
        imap_port: 993,
        smtp_host: "smtp.pessoal.com",
        smtp_port: 465,
        username: "pessoal@exemplo.com",
        // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- fixture de teste, nunca uma senha real
        password_encrypted: "cifrado-fake-de-teste",
        status: "conectado",
      })
      .execute();

    const service = new TodayPreferencesService(getAppDb());
    const availability = await service.getChannelAvailability(tenantOf(org, user));
    expect(availability.email).toBe(false);

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("desligar o digest limpa o canal salvo (nunca guarda canal órfão)", async () => {
    const org = await createSyntheticOrg("fase07-digest-toggle-off");
    const user = await createSyntheticUser(org, "user@fase07-digest-toggle-off.test");
    await getMigratorDb()
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: org.id,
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

    const service = new TodayPreferencesService(getAppDb());
    await service.saveDigestPreferences(tenantOf(org, user), user.id, true, "email");
    const off = await service.saveDigestPreferences(tenantOf(org, user), user.id, false, null);
    expect(off).toEqual({ digestEnabled: false, digestChannel: null });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("ligar sem escolher canal recusa com 400", async () => {
    const org = await createSyntheticOrg("fase07-digest-no-channel");
    const user = await createSyntheticUser(org, "user@fase07-digest-no-channel.test");
    const service = new TodayPreferencesService(getAppDb());

    await expect(
      service.saveDigestPreferences(tenantOf(org, user), user.id, true, undefined),
    ).rejects.toMatchObject({ status: 400 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });
});
