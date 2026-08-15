import { defineConfig } from "vitest/config";

/**
 * Doc 18 §2 Fase 1, item 4 — primeiro teste automatizado de host-guard/token-crypto (zero
 * cobertura em ambas as cópias duplicadas até esta consolidação). Sem decorators (funções
 * puras) — esbuild padrão do Vitest basta, mesmo espírito de infra/temporal/vitest.config.ts.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.spec.ts"],
    testTimeout: 15000,
  },
});
