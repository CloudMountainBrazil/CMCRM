import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ContingencyLimitKey } from "../../src/modules/cmiam-contingency/contingency-limit-key.js";

/**
 * Revisão de segurança do login e da contingência, BAIXO: o HMAC dos contadores de limite tem chave
 * PRÓPRIA em arquivo 600 — sem fallback para `AUTH_JWT_SECRET` nem para string vazia — e falha FECHADO.
 */
describe("ContingencyLimitKey: chave própria, falha fechada", () => {
  let dir: string;
  const arquivo = (modo = 0o600, conteudo: Buffer = randomBytes(32)) => {
    const caminho = path.join(dir, `k-${randomBytes(4).toString("hex")}`);
    writeFileSync(caminho, conteudo, { mode: modo });
    chmodSync(caminho, modo);
    return caminho;
  };
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "limit-key-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("sem o arquivo NÃO cai no segredo do JWT nem em string vazia: lança", () => {
    const chave = new ContingencyLimitKey({ AUTH_JWT_SECRET: "x".repeat(64) });
    expect(() => chave.hmac("par", "a@b.test", "ip-a")).toThrow(/LIMIT_KEY_FILE não definido/);
    expect(() =>
      new ContingencyLimitKey({ CMIAM_CONTINGENCY_LIMIT_KEY_FILE: "  " }).carregar(),
    ).toThrow();
  });

  it("arquivo aberto demais, ausente ou do tamanho errado é recusado, sem mostrar o conteúdo", () => {
    for (const env of [
      { CMIAM_CONTINGENCY_LIMIT_KEY_FILE: arquivo(0o644) },
      { CMIAM_CONTINGENCY_LIMIT_KEY_FILE: path.join(dir, "nao-existe") },
      { CMIAM_CONTINGENCY_LIMIT_KEY_FILE: arquivo(0o600, Buffer.from("curta")) },
    ]) {
      expect(() => new ContingencyLimitKey(env).carregar()).toThrow();
    }
  });

  it("com o arquivo 600: HMAC estável, que depende da chave, do domínio e das partes", () => {
    const a = new ContingencyLimitKey({ CMIAM_CONTINGENCY_LIMIT_KEY_FILE: arquivo() });
    const b = new ContingencyLimitKey({ CMIAM_CONTINGENCY_LIMIT_KEY_FILE: arquivo() });
    const h = a.hmac("par", "a@b.test", "ip-a");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hmac("par", "a@b.test", "ip-a")).toBe(h);
    expect(b.hmac("par", "a@b.test", "ip-a")).not.toBe(h);
    expect(a.hmac("par", "a@b.test", "ip-b")).not.toBe(h);
    expect(a.hmac("outro", "a@b.test", "ip-a")).not.toBe(h);
    expect(a.hmac("par", "a@b.test10.0.0.1", "")).not.toBe(h); // as partes não colam
  });

  it("boot: instalação ligada ao CMIaM sem a chave não sobe; sem ligação, não exige", () => {
    expect(() =>
      new ContingencyLimitKey({
        CMIAM_BOUND_ORG: "00000000-0000-0000-0000-000000000001",
      }).validarNoBoot(),
    ).toThrow();
    expect(() => new ContingencyLimitKey({}).validarNoBoot()).not.toThrow();
    expect(() =>
      new ContingencyLimitKey({
        CMIAM_BOUND_ORG: "00000000-0000-0000-0000-000000000001",
        CMIAM_CONTINGENCY_LIMIT_KEY_FILE: arquivo(),
      }).validarNoBoot(),
    ).not.toThrow();
  });
});
