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
    // Os specs compartilham UM banco e migrations-roundtrip faz down-all/up nele: em paralelo,
    // license-keyset/iacache liam colunas (0143/0144) enquanto estavam desfeitas. Mesmo padrao de apps/api.
    fileParallelism: false,
  },
});
