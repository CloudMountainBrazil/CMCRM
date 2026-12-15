import { ConfigModule } from "@nestjs/config";
import { BadRequestException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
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
 * CRM-E (A-NEW-02, dono 06/12/2026) — o org_admin NÃO rebaixa a si mesmo por `POST /users/:id/role`,
 * como já não desativa nem remove a si mesmo. Com 3 administradores a regra do "último
 * administrador" não protege: antes deste commit o autorrebaixamento respondia sucesso.
 */
describe("CRM-E: administrador não rebaixa a si mesmo (A-NEW-02)", () => {
  let org: SyntheticOrg;
  let adminA: SyntheticUser;
  let adminB: SyntheticUser;
  let adminC: SyntheticUser;
  let service: UsersTeamsService;

  const ctxOf = (actor: SyntheticUser) => ({
    organizationId: org.id,
    userId: actor.id,
    actorUserId: actor.id,
  });
  const roleOf = async (user: SyntheticUser) =>
    (
      await getMigratorDb()
        .selectFrom("users")
        .select("role")
        .where("id", "=", user.id)
        .executeTakeFirstOrThrow()
    ).role;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-e-auto-rebaixamento");
    adminA = await createSyntheticUser(org, "admin-a@crm-e.test", "org_admin");
    adminB = await createSyntheticUser(org, "admin-b@crm-e.test", "org_admin");
    adminC = await createSyntheticUser(org, "admin-c@crm-e.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
    }).compile();
    service = moduleRef.get(UsersTeamsService);
  }, 60000);

  afterAll(async () => {
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("admin A rebaixar A é recusado (400) mesmo com 3 administradores, e o papel não muda", async () => {
    await expect(
      service.setUserRole(ctxOf(adminA), adminA.id, { role: "member" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await roleOf(adminA)).toBe("org_admin");
  });

  it("admin A rebaixar B é permitido (outro usuário), e promover de volta também", async () => {
    const down = await service.setUserRole(ctxOf(adminA), adminB.id, { role: "member" });
    expect(down.role).toBe("member");
    expect(await roleOf(adminB)).toBe("member");
    const up = await service.setUserRole(ctxOf(adminA), adminB.id, { role: "org_admin" });
    expect(up.role).toBe("org_admin");
  });

  it("admin A seguir 'promovendo' a si mesmo (já é admin) é no-op, sem erro", async () => {
    const same = await service.setUserRole(ctxOf(adminA), adminA.id, { role: "org_admin" });
    expect(same.role).toBe("org_admin");
  });

  it("sem ator (teste, CMIaM) a regra não dispara: rebaixar C por chamada interna segue valendo", async () => {
    const down = await service.setUserRole(
      { organizationId: org.id, userId: "interno" },
      adminC.id,
      { role: "member" },
    );
    expect(down.role).toBe("member");
  });
});
