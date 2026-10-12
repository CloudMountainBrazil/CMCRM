/**
 * **Gate: o Tailwind continua gerando o vocabulário do `@theme`?** (doc 19 Fase 0; Fase 4,
 * etapa B, dono 10/10/2026: o pacote `design-system` saiu do app — ver histórico abaixo)
 *
 * Este script nasceu por causa de um achado real feito ao promover o pacote `design-system`
 * para dentro do workspace: o risco era conhecido desde a Fase 10 do doc 12: o Tailwind v4
 * ignora `node_modules`, e o pacote chegava por um link de workspace — sem uma raiz de scan
 * declarada, as classes GENUINAMENTE exclusivas do pacote não geravam CSS nenhum.
 * `ChartContainer`/`PieChart` simplesmente somiam da tela, sem erro de build e sem erro de
 * typecheck.
 *
 * Na Fase 4 (etapa A) o CSS do app — `@theme`, `@utility`, `@layer base` — voltou a morar em
 * `apps/web/src/styles.css`, e na etapa B o pacote `design-system` saiu do app de vez
 * (`shell/Topbar.tsx`, seu único consumidor, foi apagado). O RISCO continua o mesmo, só mudou
 * de lugar: o `@theme` migrado gera classes (`bg-surface`, `shadow-ds-card` etc.) a partir de
 * tokens que agora também vivem só em `apps/web/src` — se esse `@theme` parar de ser escaneado
 * ou algum token sumir, as classes que dependem dele deixam de existir no CSS, de novo sem
 * erro de build e sem erro de typecheck.
 *
 * O achado que já pagamos é que **o servidor de desenvolvimento esconde a falha**. Ao remover o
 * `@source` de propósito para provar que a suíte e2e detectava a regressão, a spec continuou
 * verde: contra `vite dev`, `getComputedStyle` ainda devolvia o valor real. Só o BUILD revela —
 * as classes abaixo caem a zero ocorrências no CSS gerado. Por isso a prova desta regressão não
 * pode viver na e2e: ela roda contra o dev server, que é justamente onde o defeito não aparece.
 * Vive aqui, contra o artefato de produção.
 *
 * Uso: `pnpm --filter web verify:theme-css`
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distAssets = join(webRoot, "dist", "assets");

/**
 * Classes que **só** nascem do `@theme`/`@utility` migrado em `apps/web/src/styles.css` —
 * confirmado uma a uma no CSS de produção gerado ao escrever este gate (Fase 4, etapa B).
 * Cada uma depende de um token em `@theme` que não existe em lugar nenhum fora desta folha; se
 * o `@theme` parar de ser gerado, ou o token sumir, a classe correspondente cai a zero
 * ocorrências aqui, do mesmo jeito que `aspect-video`/`.ds-shine` caíam quando o `@source` do
 * pacote antigo sumia.
 */
const SENTINELAS = [
  { classe: "bg-surface", origem: "@theme --color-surface" },
  { classe: "border-border-strong", origem: "@theme --color-border-strong" },
  { classe: "text-text-muted", origem: "@theme --color-text-muted" },
  { classe: "shadow-ds-card", origem: "@theme --shadow-ds-card" },
  { classe: "skeleton-line", origem: "@utility skeleton-line" },

  /*
   * Escala tipográfica do CMCRM (Fase 1, feedbacks do dono 12/10/2026). Mesmo risco das
   * sentinelas acima, com uma volta extra: o `@utility type-*` só é emitido porque
   * `@source inline(...)` força a emissão em `styles.css` — sem essa linha, nem o `@utility`
   * sozinho bastaria, já que `type-page-title`/`type-sub-title`/`type-kpi` ainda não têm
   * nenhum consumidor real em `shared/*`. Perder o `@utility` OU o `@source inline(...)` é
   * invisível no dev server, igual ao achado original deste gate.
   */
  { classe: "type-page-title", origem: "@utility type-page-title" },
  { classe: "type-card-title", origem: "@utility type-card-title" },
  { classe: "type-sub-title", origem: "@utility type-sub-title" },
  { classe: "type-eyebrow", origem: "@utility type-eyebrow" },
  { classe: "type-body", origem: "@utility type-body" },
  { classe: "type-aux", origem: "@utility type-aux" },
  { classe: "type-badge", origem: "@utility type-badge" },
  { classe: "type-kpi", origem: "@utility type-kpi" },

  /*
   * Fase 2 dos feedbacks do dono (12/10/2026): a escala ganha 4 papeis que o censo do
   * PreSales tinha e a Fase 1 ainda nao nomeava — th, dado mono secundario e os dois botoes.
   * Mesmo risco das 8 acima: so nascem pelo `@source inline(...)`.
   */
  { classe: "type-th", origem: "@utility type-th" },
  { classe: "type-meta", origem: "@utility type-meta" },
  { classe: "type-button", origem: "@utility type-button" },
  { classe: "type-button-sm", origem: "@utility type-button-sm" },

  /*
   * Fase 5 da casca (feedbacks do dono 12/10/2026): descricao de segunda linha dos itens do
   * menu lateral da Administracao, copia do PreSales. Mesmo risco das demais: so nasce pelo
   * `@source inline(...)`.
   */
  { classe: "type-caption", origem: "@utility type-caption" },
];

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
    "\nO Tailwind parou de gerar o vocabulário do @theme migrado em apps/web/src/styles.css.\n" +
      "Confira o @theme/@utility em apps/web/src/styles.css e os tokens em apps/web/src/tokens.css\n" +
      "— sem eles as classes acima somem em produção, e o servidor de desenvolvimento NÃO mostra isso.",
  );
  process.exit(1);
}
console.log("\n@theme escaneado: as classes do vocabulário migrado estão no CSS de produção.");
