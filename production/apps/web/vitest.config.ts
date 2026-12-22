import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

/**
 * Doc 18 §2 Fase 2, item 8: primeiro teste automatizado real de `apps/web` — zero suíte
 * configurada antes desta fase. `jsdom` (não `happy-dom`) porque o Error Boundary (item 1)
 * e os componentes decompostos (item 2) usam APIs de DOM reais via
 * `@testing-library/react`; mesma dupla vitest+swc-free do resto do monorepo não se aplica
 * aqui (sem decorators/DI, `@vitejs/plugin-react` já cobre JSX/Fast Refresh).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    globals: false,
    environment: "jsdom",
    // Node 25+ liga um `localStorage` global próprio (undefined sem --localstorage-file), que
    // encobre o do jsdom. Desligado nos workers de teste; o produto roda no navegador.
    execArgv: ["--no-experimental-webstorage"],
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    css: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "html", "lcov"],
      reportsDirectory: "../../../artifacts/test-results/fase-02-frontend/coverage/web",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/main.tsx",
        "src/**/*.d.ts",
        "src/**/*.test.{ts,tsx}",
        "src/**/*.spec.{ts,tsx}",
        "src/router.ts",
        "src/routes/**",
      ],
    },
  },
});
