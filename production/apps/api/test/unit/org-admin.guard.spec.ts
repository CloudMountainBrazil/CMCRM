import type { ExecutionContext } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OrgAdminGuard } from "../../src/modules/permissions/org-admin.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * `OrgAdminGuard` é a fronteira de permissão REAL do backend (comentário do próprio
 * arquivo) — R12/CMCRM-P1-014 não lista este arquivo entre os de complexidade cognitiva
 * alta, mas é a base de RBAC de todo o módulo de Administração; sem teste de proteção aqui,
 * qualquer regressão futura (ex. trocar `===` por lógica mais "esperta") vira bypass de
 * permissão silencioso. Roda contra o banco de teste real (não mock de Kysely) para também
 * cobrir a query SQL em si, não só o `if`.
 */
function fakeContext(request: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe("OrgAdminGuard", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let member: SyntheticUser;
  let guard: OrgAdminGuard;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase02-rbac");
    admin = await createSyntheticUser(org, "admin@rbac.test", "org_admin");
    member = await createSyntheticUser(org, "member@rbac.test", "member");
    guard = new OrgAdminGuard(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("org_admin real passa (canActivate true)", async () => {
    const ok = await guard.canActivate(
      fakeContext({
        tenantContext: { organizationId: org.id },
        authClaims: { email: admin.email },
      }),
    );
    expect(ok).toBe(true);
  });

  it("member (perfil de negócio, não org_admin) recebe 403", async () => {
    await expect(
      guard.canActivate(
        fakeContext({
          tenantContext: { organizationId: org.id },
          authClaims: { email: member.email },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("sem tenantContext (JwtAuthGuard não rodou) recebe 403, nunca passa", async () => {
    await expect(
      guard.canActivate(fakeContext({ authClaims: { email: admin.email } })),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("sem e-mail identificável no token recebe 403", async () => {
    await expect(
      guard.canActivate(fakeContext({ tenantContext: { organizationId: org.id }, authClaims: {} })),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("e-mail de usuário que não existe na organização recebe 403 (não 500, não bypass)", async () => {
    await expect(
      guard.canActivate(
        fakeContext({
          tenantContext: { organizationId: org.id },
          authClaims: { email: "ninguem@rbac.test" },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("fail-closed: erro de banco na checagem nunca vira 'permitido' (nega, não deixa passar)", async () => {
    // organizationId inválido (não-UUID) força erro real do driver Postgres na query interna
    // do guard — exercita o branch `catch` de verdade, não um mock de exceção.
    await expect(
      guard.canActivate(
        fakeContext({
          tenantContext: { organizationId: "não-é-um-uuid" },
          authClaims: { email: admin.email },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});
