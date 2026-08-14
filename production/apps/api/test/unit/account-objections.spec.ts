import { afterAll, describe, expect, it } from "vitest";
import { AccountObjectionsService } from "../../src/modules/account-objections/account-objections.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — CRUD mínimo de `account_objections` completado nesta leva: `updateStatus()`
 * (endpoint `PATCH /account-objections/:id`). `create()`/`list()` já tinham cobertura indireta
 * via `ai-approval-decision.listener.spec.ts`; este spec cobre o que faltava.
 */
describe("AccountObjectionsService.updateStatus — CRUD mínimo (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("marca aberta -> resolvida, e o registro reflete o novo status", async () => {
    const org = await createSyntheticOrg("fase07-objection-status");
    const admin = await createSyntheticUser(org, "admin@fase07-objection-status.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste objeção status");

    const service = new AccountObjectionsService(getAppDb());
    const created = await service.create(tenantOf(org, admin), {
      companyId,
      opportunityId: null,
      sourceType: "manual",
      text: "Cliente achou o preço alto",
    });
    expect(created.status).toBe("aberta");

    const updated = await service.updateStatus(tenantOf(org, admin), created.id, "resolvida");
    expect(updated.status).toBe("resolvida");

    const listed = await service.list(tenantOf(org, admin), companyId);
    expect(listed).toHaveLength(1);
    expect(listed[0].status).toBe("resolvida");

    await deleteSyntheticOrg(org.id);
  });

  it("objeção de outra organização: 404 honesto, nunca confirma existência cross-tenant", async () => {
    const orgA = await createSyntheticOrg("fase07-objection-org-a");
    const adminA = await createSyntheticUser(
      orgA,
      "admin@fase07-objection-org-a.test",
      "org_admin",
    );
    const companyA = await createSyntheticCompany(orgA, "Empresa A");

    const orgB = await createSyntheticOrg("fase07-objection-org-b");
    const adminB = await createSyntheticUser(
      orgB,
      "admin@fase07-objection-org-b.test",
      "org_admin",
    );

    const service = new AccountObjectionsService(getAppDb());
    const created = await service.create(tenantOf(orgA, adminA), {
      companyId: companyA,
      opportunityId: null,
      sourceType: "manual",
      text: "Objeção da organização A",
    });

    await expect(
      service.updateStatus(tenantOf(orgB, adminB), created.id, "resolvida"),
    ).rejects.toMatchObject({ status: 404 });

    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
  });
});
