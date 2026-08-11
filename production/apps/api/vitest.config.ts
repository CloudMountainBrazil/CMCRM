import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

/**
 * Fase 2 (docs/engineering-control/prompts/fase-02-testes.md, seção 14): Vitest escolhido
 * sobre Jest — sem atrito real de compatibilidade com decorators do NestJS confirmado nesta
 * fase, desde que a transformação TS use SWC (não o esbuild padrão do Vitest, que não emite
 * `decoratorMetadata`, exigido por `reflect-metadata`/injeção de dependência do Nest).
 * `unplugin-swc` + `.swcrc` (decorators+decoratorMetadata) resolve isso sem trocar de runner.
 */
export default defineConfig({
  plugins: [swc.vite()],
  test: {
    globals: false,
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.spec.ts", "src/**/*.spec.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    // Testes de integração (isolamento cross-tenant, migrations) compartilham o MESMO
    // Postgres de teste (porta 5546) — rodar arquivos em paralelo descontrolado arrisca
    // condição de corrida entre setup/teardown de organizações sintéticas de specs
    // diferentes. Sequencial dentro de cada arquivo já é o padrão do Vitest; aqui também
    // serializamos entre arquivos (mesmo cuidado documentado no handoff da Fase 1 para
    // `pnpm run typecheck --workspace-concurrency=1` — host de dev com RAM limitada).
    fileParallelism: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "html", "lcov"],
      reportsDirectory: "../../../artifacts/test-results/fase-02/coverage/api",
      include: ["src/**/*.ts"],
      exclude: ["src/main.ts", "src/**/*.module.ts", "src/**/dto/**", "src/**/*.d.ts"],
    },
  },
});
