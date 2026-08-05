import { describe, expect, it, beforeAll } from "vitest";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet, type JWTVerifyGetKey, type CryptoKey } from "jose";
import { verifyPushToken } from "../src/pubsub/verifyPushToken.js";

const AUDIENCE = "https://cmcrm-spike08.example/pubsub/gmail";

describe("pubsub OIDC push token verification", () => {
  let jwks: JWTVerifyGetKey;
  let privateKey: CryptoKey;
  let otherPrivateKey: CryptoKey;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "test-key";
    jwk.alg = "RS256";
    jwks = createLocalJWKSet({ keys: [jwk] });
    otherPrivateKey = (await generateKeyPair("RS256")).privateKey;
  });

  async function sign(overrides: { audience?: string; issuer?: string; expSeconds?: number; key?: CryptoKey } = {}) {
    return new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuedAt()
      .setIssuer(overrides.issuer ?? "https://accounts.google.com")
      .setAudience(overrides.audience ?? AUDIENCE)
      .setExpirationTime(overrides.expSeconds ?? "5m")
      .sign(overrides.key ?? privateKey);
  }

  it("aceita um token válido assinado pela chave confiada", async () => {
    const token = await sign();
    const result = await verifyPushToken(`Bearer ${token}`, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(true);
  });

  it("rejeita quando o header Authorization está ausente", async () => {
    const result = await verifyPushToken(undefined, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });

  it("rejeita quando falta o prefixo Bearer", async () => {
    const token = await sign();
    const result = await verifyPushToken(token, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });

  it("rejeita audience diferente da esperada", async () => {
    const token = await sign({ audience: "https://outra.example" });
    const result = await verifyPushToken(`Bearer ${token}`, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });

  it("rejeita issuer diferente do Google", async () => {
    const token = await sign({ issuer: "https://nao-e-o-google.example" });
    const result = await verifyPushToken(`Bearer ${token}`, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });

  it("rejeita token expirado", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setIssuer("https://accounts.google.com")
      .setAudience(AUDIENCE)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 1)
      .sign(privateKey);
    const result = await verifyPushToken(`Bearer ${token}`, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });

  it("rejeita token assinado por uma chave diferente da confiada (payload adulterado)", async () => {
    const token = await sign({ key: otherPrivateKey });
    const result = await verifyPushToken(`Bearer ${token}`, { expectedAudience: AUDIENCE, jwks });
    expect(result.valid).toBe(false);
  });
});
