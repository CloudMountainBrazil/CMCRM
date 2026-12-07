import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A-C-03 (07/12/2026): `cmcrm-automation-sweep` nunca existiu numa instalação feita pelo roteiro,
 * porque `ensure-automation-sweep-schedule.ts` existia mas não estava no `package.json` nem no
 * INSTALACAO.md (e `ensure-ai-run-expiration-schedule` estava no `package.json`, mas fora do
 * roteiro). Este teste trava a deriva: todo `scripts/ensure-*.ts` tem script no `package.json` e
 * linha no roteiro de INSTALACAO.md, e os três documentos dizem o mesmo número de agendadores.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPORAL = path.resolve(here, "..");
const DEDICATED = path.resolve(TEMPORAL, "../dedicated");

const ensureNames = readdirSync(path.join(TEMPORAL, "scripts"))
  .filter((f) => /^ensure-.+\.ts$/.test(f))
  .map((f) => f.replace(/\.ts$/, ""))
  .sort();
const pkg = JSON.parse(readFileSync(path.join(TEMPORAL, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const doc = (f: string) => readFileSync(path.join(DEDICATED, f), "utf8");

describe("agendadores: scripts ensure-* × package.json × roteiro de instalação", () => {
  it("há scripts ensure-* para conferir", () => {
    expect(ensureNames.length).toBeGreaterThanOrEqual(15);
  });

  it("todo scripts/ensure-*.ts tem entrada no package.json apontando para ele", () => {
    const faltando = ensureNames.filter(
      (n) => !pkg.scripts[n] || !pkg.scripts[n]!.includes(`scripts/${n}.ts`),
    );
    expect(faltando).toEqual([]);
  });

  it("todo ensure-* tem linha no roteiro do INSTALACAO.md §7", () => {
    const md = doc("INSTALACAO.md");
    const faltando = ensureNames.filter((n) => !md.includes(`pnpm run ${n}\n`));
    expect(faltando).toEqual([]);
  });

  it("o roteiro descarta o acúmulo de automation_runs ANTES de ligar o sweep", () => {
    const md = doc("INSTALACAO.md");
    const i = md.indexOf("pnpm run discard-automation-backlog");
    const j = md.indexOf("pnpm run ensure-automation-sweep-schedule");
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
  });

  it("INSTALACAO.md, INSTALACAO-DEMO-VM-NOVA.md e PUBLICACAO-DEMO.md dizem o número certo", () => {
    const n = ensureNames.length;
    expect(doc("INSTALACAO.md")).toContain(`Os ${n} agendadores`);
    expect(doc("INSTALACAO.md")).toContain(`**${n} linhas**`);
    expect(doc("INSTALACAO.md")).toContain(`lista de ${n} agendadores`);
    expect(doc("INSTALACAO-DEMO-VM-NOVA.md")).toContain(`dar ${n}`);
    expect(doc("PUBLICACAO-DEMO.md")).toContain(`Os ${n} agendadores`);
  });
});
