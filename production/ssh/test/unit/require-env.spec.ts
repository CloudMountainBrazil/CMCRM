import { describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import { requireEnv } from "../../src/config/require-env.js";

/**
 * ACH-01/ACH-02 (18/09/2026) — o helper existia (Doc 18 §2 Fase 1, item 6) mas nenhum dos 5
 * pontos que ainda embutiam `https://saasmanager-01` como fallback o usava. Cobre só o
 * contrato do helper, não os 5 chamadores: os 5 usam a MESMA função, então provar o helper
 * prova a falha alto de todos — reexecutar o mesmo cenário em cada serviço seria prova
 * redundante, não prova a mais.
 */
function configComValor(valor: string | undefined): ConfigService {
  return { get: () => valor } as unknown as ConfigService;
}

describe("requireEnv", () => {
  it("devolve o valor quando a variável está presente", () => {
    expect(requireEnv(configComValor("https://cmsaas-real.exemplo"), "CMSAAS_BASE_URL")).toBe(
      "https://cmsaas-real.exemplo",
    );
  });

  it("falha alto, com mensagem legível, quando a variável está ausente", () => {
    expect(() => requireEnv(configComValor(undefined), "CMSAAS_BASE_URL")).toThrow(
      "variável de ambiente CMSAAS_BASE_URL ausente — ver .env.example",
    );
  });

  it("falha alto também para string vazia — vazio não é valor configurado", () => {
    expect(() => requireEnv(configComValor(""), "CMSAAS_BASE_URL")).toThrow(
      "variável de ambiente CMSAAS_BASE_URL ausente — ver .env.example",
    );
  });
});
