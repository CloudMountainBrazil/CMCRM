import { sign } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { probeAvailability, testing, type Transaction } from "@cmiam/product-sdk";
import { describe, expect, it, vi } from "vitest";
import type { CmiamLoginConfig } from "../../src/modules/cmiam-login/cmiam-login.config.js";
import { CmiamOidcService } from "../../src/modules/cmiam-login/cmiam-oidc.service.js";

/**
 * Limites de prova do SDK 0.8.1 (`proof-limits-vectors.json`, casos `cmcrm`) e prazo de 5 s do
 * `/oidc/token`, sempre pelo `OidcClient` que o PRODUTO monta. Do banco só o cache de JWKS é lido,
 * por isso `withTenant` é trocado aqui.
 */
const jwks = vi.hoisted(() => ({ keys: [] as unknown[] }));
vi.mock("db", async (original) => ({
  ...(await original<object>()),
  withTenant: async () => ({ jwks: { keys: jwks.keys } }),
}));

const require = createRequire(import.meta.url);
const v = require("@cmiam/product-sdk/vectors/proof-limits-vectors.json") as {
  now: number;
  issuer: string;
  bound_org: string;
  nonce: string;
  key: { jwk: unknown };
  id_token: {
    id: string;
    product: string;
    token: string;
    expect: { ok: boolean; rule?: string };
  }[];
  probe: {
    id: string;
    iat_offset: number;
    exp_offset: number;
    expect: { cls: string; reason: string };
  }[];
};

const cliente = testing.generateEd25519("cmcrm-limites-client");
function clienteDoProduto(extra: Partial<CmiamLoginConfig> = {}) {
  const cfg: CmiamLoginConfig = {
    issuer: v.issuer,
    baseUrl: "https://cmiam.interno.example",
    caPem: "",
    pins: ["A".repeat(43)],
    clientId: "cmcrm",
    redirectUri: "https://cmcrm.cliente.example/auth/cmiam/callback",
    clientKey: { kid: cliente.kid, privateKey: cliente.privateKey },
    boundOrg: v.bound_org,
    now: () => v.now * 1000,
    ...extra,
  };
  return new CmiamOidcService(undefined as never, () => cfg).client()!;
}

describe("limites de prova do contrato (SDK 0.8.1), casos cmcrm", () => {
  it.each(v.id_token.filter((c) => c.product === "cmcrm"))("ID token $id", async (c) => {
    jwks.keys = [v.key.jwk];
    const tx = { nonce: v.nonce, createdAt: (v.now - 10) * 1000, promptLogin: false };
    const prova = clienteDoProduto().validateIdToken(c.token, tx as Transaction, {});
    if (c.expect.ok) await expect(prova).resolves.toBeDefined();
    else await expect(prova).rejects.toMatchObject({ rule: c.expect.rule });
  });

  it.each(v.probe)("sonda $id", async (c) => {
    const central = testing.generateEd25519("cmiam-limites-central");
    jwks.keys = [central.publicJwk];
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const responder: typeof fetch = async (_url, init) => {
      const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
      const entrada = `${b64({ alg: "EdDSA", typ: "cmiam-availability+jwt", kid: central.kid })}.${b64(
        {
          iss: v.issuer,
          aud: "cmcrm",
          nonce,
          iat: v.now + c.iat_offset,
          exp: v.now + c.exp_offset,
          service_state: "ok",
          contract_version: "1",
        },
      )}`;
      const assinatura = sign(null, Buffer.from(entrada), central.privateKey).toString("base64url");
      return new Response(`${entrada}.${assinatura}`, { status: 200 });
    };
    const obs = await probeAvailability(
      clienteDoProduto({ fetchImpl: responder }),
      "https://cmiam.interno.example:9443",
    );
    expect(obs).toMatchObject(c.expect);
  });
});

describe("prazo do /oidc/token", () => {
  it("CMIaM que aceita a conexão e não completa o TLS é cortado em 2 s", async () => {
    const abertas: Socket[] = [];
    const mudo = createServer((s) => abertas.push(s));
    await new Promise<void>((ok) => mudo.listen(0, "127.0.0.1", ok));
    try {
      // Sem `fetchImpl`: vale o transporte de produção, com CA e pino.
      const client = clienteDoProduto({
        baseUrl: `https://127.0.0.1:${(mudo.address() as AddressInfo).port}`,
      });
      const inicio = performance.now();
      await expect(client.exchange(client.newTransaction(), { code: "x" })).rejects.toMatchObject({
        name: expect.stringMatching(/^(AbortError|TimeoutError)$/),
      });
      const durou = performance.now() - inicio;
      // Doc 01 §6: 2 s de conexão (5 s no total) em `/oidc/token`, SDK 0.10.0.
      expect(durou).toBeGreaterThanOrEqual(1_900);
      expect(durou).toBeLessThan(4_000);
    } finally {
      abertas.forEach((s) => s.destroy());
      mudo.close();
    }
  }, 15_000);
});
