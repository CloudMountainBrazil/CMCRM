import { defineConfig } from "vitest/config";

/**
 * Fase 5 do doc 14 (D7). O que estes testes guardam é o VERBO de cada peça — restaurar, drenar,
 * tocar só se tocado, ficar fora — porque é aí que o plano erra de um jeito que ninguém percebe
 * até o dia em que o rollback roda.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.spec.ts"],
    testTimeout: 15000,
  },
});
