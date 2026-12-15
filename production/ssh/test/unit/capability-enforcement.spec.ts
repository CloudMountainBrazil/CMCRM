import type { ExecutionContext } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalDeciderGuard } from "../../src/modules/approvals/approval-decider.guard.js";
import { AiGovernanceGuard } from "../../src/modules/permissions/ai-governance.guard.js";
import { BusinessWriteGuard } from "../../src/modules/permissions/business-write.guard.js";
import { CAPABILITY_CATALOG } from "../../src/modules/permissions/capability.js";
import { ReportsViewGuard } from "../../src/modules/permissions/reports-view.guard.js";
import { SalesTargetWriteGuard } from "../../src/modules/permissions/sales-target-write.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * Fase 1 do doc 14: a autorização deixou de ser comparação de slug hardcoded e passou a ler
 * `permission_profiles.capabilities` (migration 0036). Este spec é a rede de segurança dessa
 * troca — o risco declarado no §2 da fase ("mexer em guards de autorização é a mudança mais
 * perigosa do plano inteiro"). Ele exercita os 5 guards contra o BANCO REAL, com perfis reais,
 * cobrindo os quatro caminhos que importam:
 *
 *  1. perfil COM a capacidade  -> passa;
 *  2. perfil SEM a capacidade  -> 403, mesmo tendo outras capacidades;
 *  3. `org_admin`              -> passa sempre, sem depender de perfil;
 *  4. usuário desativado       -> 403 mesmo com perfil que teria a capacidade.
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

async function createProfile(
  org: SyntheticOrg,
  slug: string,
  capabilities: string[],
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("permission_profiles")
    .values({
      organization_id: org.id,
      slug,
      name: slug,
      capabilities: JSON.stringify(capabilities),
      is_system: false,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

async function createUserWithProfile(
  org: SyntheticOrg,
  email: string,
  profileId: string | null,
  options: { role?: "org_admin" | "member"; status?: string } = {},
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("users")
    .values({
      organization_id: org.id,
      email,
      name: email,
      role: options.role ?? "member",
      status: options.status ?? "ativo",
      is_master_email: false,
      ...(profileId ? { permission_profile_id: profileId } : {}),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

describe("enforcement por capacidade (Fase 1 do doc 14)", () => {
  let org: SyntheticOrg;
  const contextFor = (email: string) => (organizationId: string) =>
    fakeContext({ tenantContext: { organizationId }, authClaims: { email } });

  const emails = {
    completo: "completo@capabilities.test",
    somenteEscrita: "escrita@capabilities.test",
    semNada: "vazio@capabilities.test",
    admin: "admin@capabilities.test",
    desativado: "desativado@capabilities.test",
    semPerfil: "sem-perfil@capabilities.test",
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-capabilities");
    const todas = await createProfile(
      org,
      "perfil-completo",
      CAPABILITY_CATALOG.map((c) => c.key),
    );
    const somenteEscrita = await createProfile(org, "perfil-escrita", ["business.write"]);
    const vazio = await createProfile(org, "perfil-vazio", []);

    await createUserWithProfile(org, emails.completo, todas);
    await createUserWithProfile(org, emails.somenteEscrita, somenteEscrita);
    await createUserWithProfile(org, emails.semNada, vazio);
    await createUserWithProfile(org, emails.admin, null, { role: "org_admin" });
    await createUserWithProfile(org, emails.desativado, todas, { status: "inativo" });
    await createUserWithProfile(org, emails.semPerfil, null);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("perfil com todas as capacidades passa nos 5 guards", async () => {
    const context = contextFor(emails.completo)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new ReportsViewGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new SalesTargetWriteGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new ApprovalDeciderGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new AiGovernanceGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
  });

  it("perfil só com business.write escreve, mas é recusado nos outros quatro", async () => {
    const context = contextFor(emails.somenteEscrita)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new ReportsViewGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
    await expect(new SalesTargetWriteGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
    await expect(new ApprovalDeciderGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
    await expect(new AiGovernanceGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("perfil sem nenhuma capacidade é recusado em tudo", async () => {
    const context = contextFor(emails.semNada)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
    await expect(new ReportsViewGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("org_admin passa sempre, sem depender de perfil nenhum", async () => {
    const context = contextFor(emails.admin)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new AiGovernanceGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
    await expect(new ReportsViewGuard(getAppDb()).canActivate(context)).resolves.toBe(true);
  });

  it("usuário desativado é recusado mesmo com o perfil mais permissivo", async () => {
    const context = contextFor(emails.desativado)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
    await expect(new ReportsViewGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("member sem perfil atribuído não tem capacidade nenhuma (mudança consciente da Fase 1)", async () => {
    const context = contextFor(emails.semPerfil)(org.id);
    await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("e-mail de outra organização não passa (o guard resolve o usuário sob RLS do tenant)", async () => {
    const outraOrg = await createSyntheticOrg("fase01-capabilities-outra");
    try {
      const context = contextFor(emails.completo)(outraOrg.id);
      await expect(new BusinessWriteGuard(getAppDb()).canActivate(context)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await deleteSyntheticOrg(outraOrg.id);
    }
  });
});
