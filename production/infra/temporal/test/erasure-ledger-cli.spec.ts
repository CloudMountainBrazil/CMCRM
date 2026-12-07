import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendErasure } from "db";
import { runVerifyErasureLedger } from "../src/erasure-ledger-cli.js";

/** EXT-CRM-01: comando que confere a cadeia do livro das eliminações (hoje só havia a função). */
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), "ledger-cli-"));
  dirs.push(d);
  return d;
};
const run = async (env: NodeJS.ProcessEnv) => {
  const lines: string[] = [];
  const code = await runVerifyErasureLedger(env, (l) => lines.push(l));
  return { code, text: lines.join("\n") };
};
const ORG = "11111111-1111-4111-8111-111111111111";

describe("runVerifyErasureLedger", () => {
  it("livro íntegro com chave: exit 0, conta as linhas e não imprime a chave nem os ids", async () => {
    const d = tmp();
    const keyFile = path.join(d, "key");
    writeFileSync(keyFile, "segredo-de-teste-ledger\n", { mode: 0o400 });
    const dir = path.join(d, "l");
    const cfg = { dir, hmacKey: "segredo-de-teste-ledger" };
    await appendErasure(cfg, { org: ORG, tipo: "pessoa", id: "22222222-2222-4222-8222-222222222222", origem: "eliminacao" });
    await appendErasure(cfg, { org: ORG, tipo: "lead", id: "33333333-3333-4333-8333-333333333333", origem: "eliminacao" });
    const r = await run({ ERASURE_LEDGER_DIR: dir, ERASURE_LEDGER_HMAC_KEY_FILE: keyFile });
    expect(r.code).toBe(0);
    expect(r.text).toContain("2 linha(s)");
    expect(r.text).toContain("HMAC");
    expect(r.text).not.toContain("segredo-de-teste-ledger");
    expect(r.text).not.toContain("22222222");
  });

  it("linha adulterada: exit 1 e diz onde quebrou", async () => {
    const d = tmp();
    const dir = path.join(d, "l");
    const cfg = { dir };
    await appendErasure(cfg, { org: ORG, tipo: "pessoa", id: "22222222-2222-4222-8222-222222222222", origem: "eliminacao" });
    const seg = path.join(dir, readdirSync(dir).find((f) => f.endsWith(".jsonl"))!);
    writeFileSync(seg, readFileSync(seg, "utf8").replace('"pessoa"', '"lead"'));
    const r = await run({ ERASURE_LEDGER_DIR: dir });
    expect(r.code).toBe(1);
    expect(r.text).toContain("cadeia quebrada");
    expect(r.text).toContain(":1");
  });

  it("chave errada para um livro com HMAC: exit 1 (é o risco de recriar o worker sem a chave)", async () => {
    const d = tmp();
    const dir = path.join(d, "l");
    await appendErasure({ dir, hmacKey: "chave-certa" }, { org: ORG, tipo: "pessoa", id: "22222222-2222-4222-8222-222222222222", origem: "eliminacao" });
    const r = await run({ ERASURE_LEDGER_DIR: dir });
    expect(r.code).toBe(1);
  });

  it("arquivo de chave ilegível: exit 1, sem cair em SHA-256 puro", async () => {
    const d = tmp();
    const r = await run({ ERASURE_LEDGER_DIR: path.join(d, "l"), ERASURE_LEDGER_HMAC_KEY_FILE: path.join(d, "nao-existe") });
    expect(r.code).toBe(1);
    expect(r.text).toContain("ilegível");
  });

  it("livro vazio: exit 0", async () => {
    const r = await run({ ERASURE_LEDGER_DIR: path.join(tmp(), "vazio") });
    expect(r.code).toBe(0);
    expect(r.text).toContain("livro vazio");
  });
});
