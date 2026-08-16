import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { SimpleRateLimitGuard } from "../../src/modules/cnpj-enrichment/simple-rate-limit.guard.js";

/**
 * `cnpj-enrichment/lookup` e `/extract` não têm guard de sessão (rodam no wizard de Setup, antes
 * de qualquer tenant existir) — este guard é a única contenção real contra um IP anônimo gerando
 * custo real indefinidamente na OpenAI. Zero teste até o doc 18 §2 Fase 1, item 1/2.
 */
function contextFor(ip: string) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ ip }) }),
  } as never;
}

describe("SimpleRateLimitGuard (doc 18 Fase 1)", () => {
  it("permite até o teto e recusa a próxima com 429", () => {
    const guard = new SimpleRateLimitGuard();
    const context = contextFor("ip-cnpj-a");
    for (let index = 0; index < 20; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });

  it("IPs diferentes têm cota independente", () => {
    const guard = new SimpleRateLimitGuard();
    for (let index = 0; index < 20; index += 1) {
      guard.canActivate(contextFor("ip-cnpj-b"));
    }
    expect(() => guard.canActivate(contextFor("ip-cnpj-b"))).toThrow(HttpException);
    // Outro IP não herda o consumo do primeiro — negação de serviço por IP não vaza para todos.
    expect(guard.canActivate(contextFor("ip-cnpj-c"))).toBe(true);
  });

  it("429 traz mensagem específica de enriquecimento de CNPJ", () => {
    const guard = new SimpleRateLimitGuard();
    const context = contextFor("ip-cnpj-d");
    for (let index = 0; index < 20; index += 1) guard.canActivate(context);
    try {
      guard.canActivate(context);
      throw new Error("deveria ter lançado 429");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const response = (error as HttpException).getResponse() as { message: string };
      expect(response.message).toContain("enriquecimento de CNPJ");
    }
  });
});
