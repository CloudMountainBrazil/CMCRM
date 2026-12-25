import { afterAll, describe, expect, it } from "vitest";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

describe("pedido de titular: responsável", () => {
  it("grava, troca e recusa usuário de outra organização", async () => {
    const org = await createSyntheticOrg("dsr-resp-a");
    const outra = await createSyntheticOrg("dsr-resp-b");
    orgs.push(org.id, outra.id);
    const admin = await createSyntheticUser(org, "admin@dsr-resp-a.test", "org_admin");
    const colega = await createSyntheticUser(org, "colega@dsr-resp-a.test", "member");
    const estranho = await createSyntheticUser(outra, "x@dsr-resp-b.test", "member");
    const personId = await createSyntheticPerson(org, "Titular", ["t@exemplo.invalid"]);
    const svc = new PrivacyService(getAppDb(), {} as never);
    const tenant = tenantOf(org, admin);
    const base = { kind: "acesso", subjectType: "pessoa", subjectId: personId } as const;
    const id = (u: unknown) => (typeof u === "string" ? u : (u as { id: string }).id);

    await expect(
      svc.createDataSubjectRequest(tenant, { ...base, responsibleUserId: id(estranho) }),
    ).rejects.toThrow("usuário ativo");

    const pedido = await svc.createDataSubjectRequest(tenant, {
      ...base,
      responsibleUserId: id(admin),
    });
    await svc.assignDataSubjectRequest(tenant, pedido.id, id(colega));
    await expect(svc.assignDataSubjectRequest(tenant, pedido.id, id(estranho))).rejects.toThrow(
      "usuário ativo",
    );
    const [linha] = await svc.listDataSubjectRequests(tenant);
    expect(linha?.responsibleUserId).toBe(id(colega));
    expect(linha?.responsibleName).toBeTruthy();
  });
});
