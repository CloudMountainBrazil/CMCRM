import type { ExecutionContext } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiGovernanceGuard } from "../../src/modules/permissions/ai-governance.guard.js";
import { BusinessWriteGuard } from "../../src/modules/permissions/business-write.guard.js";
import { ApprovalDeciderGuard } from "../../src/modules/approvals/approval-decider.guard.js";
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
 * Regressão de CMCRM-P3-007 (Fase 3, segurança — Médio): `BusinessWriteGuard`,
 * `AiGovernanceGuard` e `ApprovalDeciderGuard` nunca tiveram o mesmo `try/catch`
 * fail-closed que `OrgAdminGuard` já tinha desde a revisão pós-Fase-11 — um erro de
 * banco na checagem escapava como exceção não tratada em vez de negar explicitamente,
 * vazando mensagem crua do driver Postgres. Mesmo padrão de
 * `org-admin.guard.spec.ts` (última asserção): `organizationId` inválido força erro
 * real do driver, exercitando o branch `catch` de verdade, não um mock.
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

describe("Guards de permissão — fail-closed em erro de banco (CMCRM-P3-007)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase03-guards-failclosed");
    admin = await createSyntheticUser(org, "admin@guards-failclosed.test", "org_admin");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("BusinessWriteGuard: erro de banco nunca vira 'permitido'", async () => {
    const guard = new BusinessWriteGuard(getAppDb());
    await expect(
      guard.canActivate(
        fakeContext({
          tenantContext: { organizationId: "não-é-um-uuid" },
          authClaims: { email: admin.email },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("AiGovernanceGuard: erro de banco nunca vira 'permitido'", async () => {
    const guard = new AiGovernanceGuard(getAppDb());
    await expect(
      guard.canActivate(
        fakeContext({
          tenantContext: { organizationId: "não-é-um-uuid" },
          authClaims: { email: admin.email },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("ApprovalDeciderGuard: erro de banco nunca vira 'permitido'", async () => {
    const guard = new ApprovalDeciderGuard(getAppDb());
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
