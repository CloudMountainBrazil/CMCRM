import { describe, it, expect } from "vitest";
import { createTenantTokenVerifier, tenantContextFromAuthInfo, SEED_API_KEYS } from "../src/server/tenantAuth.js";

describe("tenantAuth", () => {
  it("resolve o organizationId correto a partir de uma API key válida", async () => {
    const verifier = createTenantTokenVerifier();
    const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
    const authInfo = await verifier.verifyAccessToken(acmeKey);
    expect(authInfo.extra?.organizationId).toBe("org-acme");
    const ctx = tenantContextFromAuthInfo(authInfo);
    expect(ctx.organizationId).toBe("org-acme");
  });

  it("rejeita uma API key desconhecida", async () => {
    const verifier = createTenantTokenVerifier();
    await expect(verifier.verifyAccessToken("token-que-nunca-existiu")).rejects.toThrow();
  });

  it("nunca deixa organizationId de um tenant vazar para outro via chaves distintas", async () => {
    const verifier = createTenantTokenVerifier();
    const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
    const globexKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-globex")!;
    const ctxA = tenantContextFromAuthInfo(await verifier.verifyAccessToken(acmeKey));
    const ctxB = tenantContextFromAuthInfo(await verifier.verifyAccessToken(globexKey));
    expect(ctxA.organizationId).not.toBe(ctxB.organizationId);
  });
});
