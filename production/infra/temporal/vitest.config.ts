import { randomBytes } from "node:crypto";
import { defineConfig } from "vitest/config";

/**
 * Fase 2 (docs/engineering-control/prompts/fase-02-testes.md, plano operacional item 8) —
 * primeiro teste automatizado de `infra/temporal` (R11 na matriz de riscos: este pacote
 * nunca entrou no escopo formal de qualidade/testes de nenhuma fase até agora). Sem
 * decorators aqui (Temporal Workflow/Activity são funções simples) — esbuild padrão do
 * Vitest basta, sem precisar de SWC como em apps/api.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    // R11-03: cifra das conversas. Chave sorteada a cada execução.
    env: {
      MESSAGE_ENCRYPTION_KEYS:
        process.env.MESSAGE_ENCRYPTION_KEYS ?? `t1:${randomBytes(32).toString("base64")}`,
    },
    include: ["test/**/*.spec.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
