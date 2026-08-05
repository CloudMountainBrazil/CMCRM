import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync("src/generated", { recursive: true });

const specs: Array<[string, string]> = [
  ["openapi/presales-propostas.v1.yaml", "src/generated/presales-propostas.ts"],
  ["openapi/cmsaas-governance.v1.yaml", "src/generated/cmsaas-governance.ts"],
];

for (const [input, output] of specs) {
  console.log(`[codegen] ${input} -> ${output}`);
  execFileSync("npx", ["openapi-typescript", input, "-o", output], { stdio: "inherit" });
}

console.log("[codegen] done");
