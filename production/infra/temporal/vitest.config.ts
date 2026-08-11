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
    include: ["test/**/*.spec.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
