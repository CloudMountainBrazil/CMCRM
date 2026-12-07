import { afterEach, beforeEach } from "vitest";
import { definirUsuarioDaSessao } from "../shared/permissao.js";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// `globals: false` no vitest.config.ts (mesmo padrão de apps/api) — o auto-cleanup do
// @testing-library/react depende de `afterEach` global, que não existe aqui; registrado
// manualmente para não vazar DOM entre testes do mesmo arquivo.
afterEach(() => {
  cleanup();
});

// CRM-AUD2: por padrão a sessão dos testes é a de quem opera o CRM (`business.write`); o teste
// de permissão troca por `definirUsuarioDaSessao(...)` — o mesmo estado que a casca alimenta.
beforeEach(() => {
  definirUsuarioDaSessao({ role: "member", capabilities: ["business.write", "reports.view"] });
});
