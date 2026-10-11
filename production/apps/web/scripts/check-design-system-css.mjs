/**
 * **Gate: o Tailwind continua escaneando o design system?** (doc 19 Fase 0)
 *
 * Este script existe por causa de um achado real feito ao promover o pacote nesta fase.
 *
 * O risco é conhecido desde a Fase 10 do doc 12: o Tailwind v4 ignora `node_modules`, e o
 * `design-system` chega aqui por um link de workspace — sem uma raiz de scan declarada, as
 * classes GENUINAMENTE exclusivas do pacote não geram CSS nenhum. `ChartContainer`/`PieChart`
 * simplesmente somem da tela, sem erro de build e sem erro de typecheck.
 *
 * O achado NOVO é que **o servidor de desenvolvimento esconde a falha**. Ao remover o
 * `@source` de propósito para provar que a suíte e2e detectava a regressão, a spec continuou
 * verde: contra `vite dev`, `getComputedStyle` ainda devolvia um `aspect-ratio` real. Só o
 * BUILD revela — `aspect-video` cai de 3 ocorrências para 0 no CSS gerado, e com ele
 * `.ds-shine` (1 → 0) e os seletores `recharts-*` (6 → 0).
 *
 * Por isso a prova desta regressão não pode viver na e2e: ela roda contra o dev server, que é
 * justamente onde o defeito não aparece. Vive aqui, contra o artefato de produção.
 *
 * Uso: `pnpm --filter web verify:ds-css`
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distAssets = join(webRoot, "dist", "assets");

/**
 * Classes que **só** existem no source do design system — verificado com
 * `grep -rl <classe> apps/web/src`, que não retorna nenhum arquivo para nenhuma delas. Se
 * alguma passar a ser escrita também em `apps/web`, ela deixa de servir de sentinela e tem que
 * ser trocada aqui: uma classe que o app também usa seria gerada de qualquer jeito e o gate
 * viraria um teste que nunca falha.
 */
const SENTINELAS = [
  { classe: "aspect-video", origem: "ChartContainer" },
  { classe: "recharts-sector", origem: "ChartContainer (seletor [&_.recharts-*])" },
];
/*
 * `.ds-shine` saiu da lista na Fase 3 do refactor de interface: o `ShineBorder` virou
 * apps/web/src/shell/ShineBorder.tsx, e a classe passou a ser escrita também em `apps/web/src`
 * (a `@utility` continua em `styles.css` do pacote, mas quem a referencia agora é o app). Uma
 * classe que o app também usa seria gerada de qualquer jeito, mesmo sem `@source` nenhum — ela
 * deixou de poder provar que o Tailwind escaneia o pacote.
 */

console.log("build de produção…");
rmSync(join(webRoot, "dist"), { recursive: true, force: true });
/*
 * Caminho absoluto do binário resolvido pelo próprio workspace, em vez de \`npx vite\`: o
 * lint (\`sonarjs/no-os-command-from-path\`) recusa depender do PATH para escolher o
 * executável, e com razão — este script decide se um artefato de produção está correto.
 */
const viteBin = join(webRoot, "node_modules", ".bin", "vite");
execFileSync(viteBin, ["build", "--logLevel", "error"], { cwd: webRoot, stdio: "inherit" });

const css = readdirSync(distAssets)
  .filter((file) => file.endsWith(".css"))
  .map((file) => readFileSync(join(distAssets, file), "utf8"))
  .join("\n");

if (css.length === 0) {
  console.error("FALHOU: nenhum CSS gerado em dist/assets.");
  process.exit(1);
}

let ok = true;
for (const { classe, origem } of SENTINELAS) {
  const encontrado = css.includes(classe);
  console.log(`  ${encontrado ? "ok  " : "FALHA"} ${classe.padEnd(18)} (${origem})`);
  if (!encontrado) ok = false;
}

if (!ok) {
  console.error(
    "\nO Tailwind parou de escanear packages/design-system/src.\n" +
      'Confira o `@source "../src"` em packages/design-system/src/styles.css — sem ele os\n' +
      "gráficos somem da tela em produção, e o servidor de desenvolvimento NÃO mostra isso.",
  );
  process.exit(1);
}
console.log("\ndesign system escaneado: as classes exclusivas do pacote estão no CSS de produção.");
