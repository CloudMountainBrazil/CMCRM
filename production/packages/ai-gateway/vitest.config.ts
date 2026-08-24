import { defineConfig } from "vitest/config";

/**
 * Fase 4 do doc 14 (D11) — o gateway é o único caminho de IA do produto, e o que estes testes
 * guardam é o comportamento em FALHA (D16), que é o que não se observa rodando o caminho feliz.
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.spec.ts"],
    testTimeout: 15000,
  },
});
