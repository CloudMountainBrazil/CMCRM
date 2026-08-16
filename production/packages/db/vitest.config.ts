import { defineConfig } from "vitest/config";

/**
 * Doc 18 Fase 3, item 10 — primeiro teste automatizado de `packages/db` (as 63 migrations só
 * eram exercitadas via `migrate:up` real, nunca `down`, nem em CI nem localmente). Mesmo
 * padrão de `infra/temporal/vitest.config.ts` (sem decorators, esbuild padrão basta).
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.spec.ts"],
    testTimeout: 60000,
    hookTimeout: 120000,
  },
});
