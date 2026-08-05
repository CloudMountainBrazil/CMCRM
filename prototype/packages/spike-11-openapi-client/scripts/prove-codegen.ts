// Prova "geração" (doc 06 §22): roda o codegen de verdade a partir das duas specs YAML e
// confirma que o TypeScript gerado compila sob o mesmo tsconfig do resto do protótipo.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";

execFileSync("tsx", ["scripts/codegen.ts"], { stdio: "inherit" });

for (const f of ["src/generated/presales-propostas.ts", "src/generated/cmsaas-governance.ts"]) {
  if (!existsSync(f)) throw new Error(`[prove-codegen] arquivo esperado não gerado: ${f}`);
  const size = statSync(f).size;
  console.log(`[prove-codegen] ${f}: ${size} bytes`);
  if (size < 500) throw new Error(`[prove-codegen] ${f} suspeito de estar vazio/incompleto`);
}

console.log("[prove-codegen] typecheck (tsc --noEmit)...");
execFileSync("npx", ["tsc", "--noEmit"], { stdio: "inherit" });
console.log("[prove-codegen] OK — geração + compatibilidade de tipos confirmadas");
