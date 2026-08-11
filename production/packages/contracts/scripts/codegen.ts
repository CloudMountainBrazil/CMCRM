import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

/**
 * Gera os tipos a partir da API real rodando localmente (`pnpm --filter api dev`
 * precisa estar de pé) — nunca de uma spec estática desatualizada. Mesmo padrão do
 * Spike 11 (ADR 0011): a API é a fonte, o cliente é gerado, não escrito à mão.
 */
mkdirSync("src/generated", { recursive: true });

const apiUrl = process.env.CMCRM_API_URL ?? "http://localhost:3000/api/docs-json";
console.log(`[codegen] ${apiUrl} -> src/generated/api.ts`);
// Script de dev local (nunca roda em produção/CI sem revisão) — mesma confiança de PATH que
// `pnpm run codegen` já exige para rodar o pnpm/node em si; caminho absoluto de `npx` não é
// portátil entre gerenciadores de versão Node (nvm/volta/corepack).
// eslint-disable-next-line sonarjs/no-os-command-from-path
execFileSync("npx", ["openapi-typescript", apiUrl, "-o", "src/generated/api.ts"], {
  stdio: "inherit",
});
console.log("[codegen] done");
