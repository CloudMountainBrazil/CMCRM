import { defineConfig } from "vitest/config";

/**
 * Fase 3 do doc 18 (item 4): primeiro teste automatizado de infra/keycloak — pacote que
 * provisiona realm/client/organization/usuário de Keycloak de PRODUÇÃO e nunca teve
 * cobertura automatizada. Mesmo padrão de infra/temporal (esbuild padrão do Vitest basta,
 * sem decorators aqui).
 */
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.spec.ts"],
    // Testes reais contra um Keycloak vivo via HTTP (sem mock) — rodar bootstrap-realm.ts
    // duas vezes de ponta a ponta é mais lento que teste de unidade puro.
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
