import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// `globals: false` no vitest.config.ts (mesmo padrão de apps/api) — o auto-cleanup do
// @testing-library/react depende de `afterEach` global, que não existe aqui; registrado
// manualmente para não vazar DOM entre testes do mesmo arquivo.
afterEach(() => {
  cleanup();
});
