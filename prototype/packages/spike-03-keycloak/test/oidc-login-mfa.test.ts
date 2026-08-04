import { describe, expect, it } from "vitest";
import { passwordGrant } from "../src/oidc-client.js";
import { oidcCfg, testUser, testUserTotp } from "./setup.js";

describe("OIDC + MFA (doc 06 §22, Spike 04 — critérios OIDC e MFA)", () => {
  it("rejeita login apenas com senha quando o usuário tem TOTP obrigatório", async () => {
    const { status, body } = await passwordGrant(oidcCfg, testUser.username, testUser.password);
    expect(status).toBe(401);
    expect((body as { error: string }).error).toBe("invalid_grant");
  });

  it("rejeita código TOTP incorreto", async () => {
    const { status } = await passwordGrant(oidcCfg, testUser.username, testUser.password, "000000");
    expect(status).toBe(401);
  });

  it("aceita login com senha + código TOTP real calculado a partir do secret provisionado", async () => {
    const { status, body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    expect(status).toBe(200);
    const tokens = body as { access_token: string; token_type: string };
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.access_token.split(".")).toHaveLength(3);
  });

  it("rejeita totp reaproveitado (otpPolicyCodeReusable=false do realm)", async () => {
    const code = testUserTotp();
    const first = await passwordGrant(oidcCfg, testUser.username, testUser.password, code);
    expect(first.status).toBe(200);
    const second = await passwordGrant(oidcCfg, testUser.username, testUser.password, code);
    expect(second.status).toBe(401);
  });
});
