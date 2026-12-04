import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { erasureLedgerConfigFromEnv } from "../src/erasure-ledger.js";

/** AUD14, item 4 — a chave do HMAC do livro vem de arquivo montado, não do `worker.env`. */
const dir = mkdtempSync(path.join(tmpdir(), "aud14-key-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("erasureLedgerConfigFromEnv — chave por arquivo", () => {
  it("lê a chave do arquivo e ele tem precedência sobre a variável", () => {
    const f = path.join(dir, "k");
    writeFileSync(f, "chave-do-arquivo\n", { mode: 0o400 });
    const c = erasureLedgerConfigFromEnv({
      ERASURE_LEDGER_HMAC_KEY_FILE: f,
      ERASURE_LEDGER_HMAC_KEY: "outra",
    });
    expect(c.hmacKey).toBe("chave-do-arquivo");
  });
  it("sem arquivo, a variável antiga segue valendo; sem nenhuma, sem chave", () => {
    expect(erasureLedgerConfigFromEnv({ ERASURE_LEDGER_HMAC_KEY: "v" }).hmacKey).toBe("v");
    expect(erasureLedgerConfigFromEnv({}).hmacKey).toBeUndefined();
  });
  it("arquivo vazio (/dev/null) = sem chave; arquivo ausente = erro, nunca SHA-256 em silêncio", () => {
    expect(
      erasureLedgerConfigFromEnv({ ERASURE_LEDGER_HMAC_KEY_FILE: "/dev/null" }).hmacKey,
    ).toBeUndefined();
    expect(() =>
      erasureLedgerConfigFromEnv({ ERASURE_LEDGER_HMAC_KEY_FILE: path.join(dir, "nao-existe") }),
    ).toThrow(/ilegível \(ENOENT\)/);
  });
});
