import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { CopilotRateLimitGuard } from "../../src/modules/copilot/copilot-rate-limit.guard.js";

/**
 * Achado de revisão de segurança independente (Fase 20): sem este guard, `POST
 * /copilot/conversations/:id/messages` disparava o pipeline real de orçamento/Temporal
 * (`AiAgentsService.run()`) sem nenhum limite de taxa. Zero teste até o doc 18 §2 Fase 1, item
 * 1/2 — inclui a prova de que a cota é por USUÁRIO autenticado, não por IP (o guard roda depois
 * de `JwtAuthGuard`, então `authClaims` já está populado).
 */
function contextFor(
  claims: { email?: string; preferred_username?: string } | undefined,
  ip = "ip-copilot",
) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ authClaims: claims, ip }) }),
  } as never;
}

describe("CopilotRateLimitGuard (doc 18 Fase 1)", () => {
  it("permite até o teto e recusa a próxima com 429", () => {
    const guard = new CopilotRateLimitGuard();
    const context = contextFor({ email: "ana@x.test" });
    for (let index = 0; index < 12; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });

  it("usuários diferentes atrás do mesmo IP (NAT de escritório) têm cota independente", () => {
    const guard = new CopilotRateLimitGuard();
    for (let index = 0; index < 12; index += 1) {
      guard.canActivate(contextFor({ email: "ana@x.test" }, "ip-nat"));
    }
    expect(() => guard.canActivate(contextFor({ email: "ana@x.test" }, "ip-nat"))).toThrow(
      HttpException,
    );
    // Bruno está atrás do MESMO IP — se a chave fosse por IP (como o SimpleRateLimitGuard), ele
    // herdaria o consumo de Ana. A chave é por usuário: cota própria.
    expect(guard.canActivate(contextFor({ email: "bruno@x.test" }, "ip-nat"))).toBe(true);
  });

  it("sem authClaims (JwtAuthGuard não populou) cai para IP como fallback, não fica ilimitado", () => {
    const guard = new CopilotRateLimitGuard();
    const context = contextFor(undefined, "ip-sem-claims");
    for (let index = 0; index < 12; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });

  it("preferred_username é usado quando email não está presente", () => {
    const guard = new CopilotRateLimitGuard();
    const context = contextFor({ preferred_username: "carla" });
    for (let index = 0; index < 12; index += 1) guard.canActivate(context);
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });
});
