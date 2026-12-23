import { createRequire } from "node:module";
import { checkVerifier, codeH, normalizeContingencyCode } from "@cmiam/product-sdk";
import { describe, expect, it } from "vitest";
import { lerCodigosDeR17 } from "../../src/modules/cmiam-contingency/contingency-codes.js";

/**
 * Vetores de contingência do contrato (SDK 0.8.1), nos casos `cmcrm`, pelas funções que o produto
 * chama no login de queda e pelo leitor de códigos do R17. Os demais vetores rodam em
 * `cmiam-machine-routes` (HTTP real), `cmiam-login` (JWS) e `cmiam-catalog-entry`.
 */
const require = createRequire(import.meta.url);
const verificador = require("@cmiam/product-sdk/vectors/verifier-vectors.json") as {
  alg: "scrypt-n17-r8-p1-v1";
  pepper_b64u: string;
  cases: {
    id: string;
    product: string;
    password: string;
    external_id: string;
    salt_b64u: string;
    stored_b64u: string;
  }[];
  code_cases: {
    id: string;
    product: string;
    external_id: string;
    code_id: string;
    normalized_code: string;
    h_b64u: string;
  }[];
};
const codigos = require("@cmiam/product-sdk/vectors/contingency-code-vectors.json") as {
  cases: { id: string; product: string; input: string; expect: string | null }[];
};
const bytes = (v: string) => new Uint8Array(Buffer.from(v, "base64url"));

describe("vetores de contingência do contrato, casos cmcrm", () => {
  it.each(verificador.cases.filter((c) => c.product === "cmcrm"))("verificador $id", async (c) => {
    const conferir = (password: string) =>
      checkVerifier({
        password,
        product: "cmcrm",
        externalId: c.external_id,
        stored: { alg: verificador.alg, salt: bytes(c.salt_b64u), value: bytes(c.stored_b64u) },
        pepper: bytes(verificador.pepper_b64u),
      });
    expect(await conferir(c.password)).toBe(true);
    expect(await conferir(`${c.password}x`)).toBe(false);
  });

  it.each(verificador.code_cases.filter((c) => c.product === "cmcrm"))("código $id", (c) => {
    expect(lerCodigosDeR17([{ code_id: c.code_id, h: c.h_b64u }])).toHaveLength(1);
    const h = codeH({
      product: "cmcrm",
      externalId: c.external_id,
      codeId: c.code_id,
      normalizedCode: c.normalized_code,
    });
    expect(Buffer.from(h).toString("base64url")).toBe(c.h_b64u);
  });

  it.each(codigos.cases.filter((c) => c.product === "cmcrm"))("normalização $id", (c) => {
    expect(normalizeContingencyCode(c.input, "cmcrm")).toBe(c.expect);
  });
});
