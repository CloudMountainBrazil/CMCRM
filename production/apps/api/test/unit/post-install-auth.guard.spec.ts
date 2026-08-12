import type { ExecutionContext } from "@nestjs/common";
import type { Database } from "db";
import type { Kysely } from "kysely";
import { describe, expect, it, vi } from "vitest";
import { PostInstallAuthGuard } from "../../src/modules/cnpj-enrichment/post-install-auth.guard.js";
import type { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";

/**
 * Regressão de CMCRM-P3-002 (Fase 3, segurança — Alto): `POST /cnpj-enrichment/extract`
 * (custo real de OpenAI) era público para sempre, não só durante o wizard de Setup — sem
 * gate equivalente ao já existente em `organizations/bootstrap`. Unit test isolado (mesmo
 * padrão de `org-admin.guard.spec.ts`): mocka só o ponto de decisão (existe organização?
 * `JwtAuthGuard` real permite?) para provar a lógica OR do guard sem depender de estado
 * real do banco compartilhado nem de verificação de token do Keycloak (já coberta em
 * outro teste).
 */
function fakeBootstrapDb(hasAnyOrganization: boolean): Kysely<Database> {
  const executeTakeFirst = async () => (hasAnyOrganization ? { id: "org-existente" } : undefined);
  const limit = () => ({ executeTakeFirst });
  const select = () => ({ limit });
  const selectFrom = () => ({ select });
  return { selectFrom } as unknown as Kysely<Database>;
}

function fakeJwtAuthGuard(behavior: () => Promise<boolean>): JwtAuthGuard {
  return { canActivate: vi.fn(behavior) } as unknown as JwtAuthGuard;
}

function fakeContext(): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers: {} }),
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe("PostInstallAuthGuard (cnpj-enrichment/extract)", () => {
  it("nenhuma organização existe ainda: permite sem token e NUNCA delega ao JwtAuthGuard", async () => {
    const jwt = fakeJwtAuthGuard(async () => true);
    const guard = new PostInstallAuthGuard(fakeBootstrapDb(false), jwt);

    const allowed = await guard.canActivate(fakeContext());

    expect(allowed).toBe(true);
    expect(jwt.canActivate).not.toHaveBeenCalled();
  });

  it("já existe organização (instalação em uso): delega ao JwtAuthGuard e nega se ele negar", async () => {
    const jwt = fakeJwtAuthGuard(async () => {
      throw new Error("Authorization: Bearer <token> ausente");
    });
    const guard = new PostInstallAuthGuard(fakeBootstrapDb(true), jwt);

    await expect(guard.canActivate(fakeContext())).rejects.toThrow(
      "Authorization: Bearer <token> ausente",
    );
    expect(jwt.canActivate).toHaveBeenCalledTimes(1);
  });

  it("já existe organização: delega ao JwtAuthGuard e permite se ele permitir (sessão real válida)", async () => {
    const jwt = fakeJwtAuthGuard(async () => true);
    const guard = new PostInstallAuthGuard(fakeBootstrapDb(true), jwt);

    const allowed = await guard.canActivate(fakeContext());

    expect(allowed).toBe(true);
    expect(jwt.canActivate).toHaveBeenCalledTimes(1);
  });
});
