import { describe, expect, it } from "vitest";
import { passwordGrant, type TokenResponse } from "../src/oidc-client.js";
import { createTokenVerifier } from "../src/jwt-verify.js";
import { oidcCfg, testUser, testUserTotp } from "./setup.js";

describe("Validação de token (doc 06 §22, critério 'token' — emissão e validação)", () => {
  it("valida assinatura real (RS256) contra o JWKS do realm e as claims iss/aud", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;

    const verify = createTokenVerifier(oidcCfg.baseUrl, oidcCfg.realm, "account");
    const claims = await verify(access_token);
    expect(claims.iss).toBe(`${oidcCfg.baseUrl}/realms/${oidcCfg.realm}`);
    expect(claims.preferred_username).toBe(testUser.username);
  });

  it("rejeita token com assinatura adulterada", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;
    const [header, payload, signature] = access_token.split(".");
    const tamperedSignature = signature!.slice(0, -4) + (signature!.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
    const tampered = `${header}.${payload}.${tamperedSignature}`;

    const verify = createTokenVerifier(oidcCfg.baseUrl, oidcCfg.realm, "account");
    await expect(verify(tampered)).rejects.toThrow();
  });

  it("rejeita token com audience diferente da esperada", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;

    const verify = createTokenVerifier(oidcCfg.baseUrl, oidcCfg.realm, "audience-que-nao-existe");
    await expect(verify(access_token)).rejects.toThrow();
  });
});
