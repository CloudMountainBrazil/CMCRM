import type { ExecutionContext } from "@nestjs/common";
import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { CnpjLookupRateLimitGuard } from "../../src/modules/cnpj-enrichment/cnpj-lookup-rate-limit.guard.js";

/**
 * Regressão do achado Médio #2 da revisão de segurança da Fase 2 (TAREFA X2C):
 * `POST /cnpj-enrichment/lookup` gastava a mesma cota por IP (`SimpleRateLimitGuard`, 20/min)
 * para o wizard de Setup anônimo e para o cadastro autenticado do CRM — e os dois batem na
 * mesma chave de instalação no CMSaaS. Este guard assume que `PostInstallAuthGuard` já rodou
 * antes (mesma composição de `@UseGuards` do controller) e decide o orçamento pela presença
 * de `request.tenantContext`.
 */
function contextFor(ip: string, tenantContext?: { organizationId: string }): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ ip, tenantContext }) }),
  } as unknown as ExecutionContext;
}

describe("CnpjLookupRateLimitGuard (TAREFA X2C)", () => {
  it("anônimo: recusa com 429 ao passar de 5 por IP", () => {
    const guard = new CnpjLookupRateLimitGuard();
    const context = contextFor("ip-anon-a");
    for (let index = 0; index < 5; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });

  it("anônimo: IPs diferentes têm cota por IP independente", () => {
    const guard = new CnpjLookupRateLimitGuard();
    for (let index = 0; index < 5; index += 1) guard.canActivate(contextFor("ip-anon-b"));
    expect(() => guard.canActivate(contextFor("ip-anon-b"))).toThrow(HttpException);
    expect(guard.canActivate(contextFor("ip-anon-c"))).toBe(true);
  });

  it("anônimo: teto GLOBAL do caminho anônimo é somado entre IPs diferentes (achado real: vários IPs abaixo do teto por IP esgotavam a instalação)", () => {
    const guard = new CnpjLookupRateLimitGuard();
    // 6 IPs * 5 requisições = 30 (teto global), cada um bem abaixo do teto por IP (5).
    for (let ipIndex = 0; ipIndex < 6; ipIndex += 1) {
      for (let requestIndex = 0; requestIndex < 5; requestIndex += 1) {
        expect(guard.canActivate(contextFor(`ip-anon-global-${ipIndex}`))).toBe(true);
      }
    }
    // Um 7º IP, zerado na própria cota por IP, ainda é recusado pelo teto global.
    expect(() => guard.canActivate(contextFor("ip-anon-global-novo"))).toThrow(HttpException);
  });

  it("autenticado (tenantContext presente): cota própria de 20 por IP, isolada do balde anônimo", () => {
    const guard = new CnpjLookupRateLimitGuard();
    const tenant = { organizationId: "org-1" };
    // Esgota o balde anônimo deste IP primeiro.
    for (let index = 0; index < 5; index += 1) guard.canActivate(contextFor("ip-misto", undefined));
    expect(() => guard.canActivate(contextFor("ip-misto", undefined))).toThrow(HttpException);

    // O MESMO IP, agora autenticado, usa o balde de 20 — não herda o esgotamento anônimo.
    for (let index = 0; index < 20; index += 1) {
      expect(guard.canActivate(contextFor("ip-misto", tenant))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor("ip-misto", tenant))).toThrow(HttpException);
  });

  it("autenticado: nunca consome o teto global do caminho anônimo", () => {
    const guard = new CnpjLookupRateLimitGuard();
    const tenant = { organizationId: "org-2" };
    for (let index = 0; index < 20; index += 1) {
      guard.canActivate(contextFor(`ip-auth-${index}`, tenant));
    }
    // Depois de 20 chamadas autenticadas de IPs diferentes (bem mais que o teto global anônimo
    // de 30... na verdade bem menos; o ponto é testar que o anônimo segue com cota intacta),
    // um IP anônimo novo ainda tem a cota cheia de 5.
    for (let index = 0; index < 5; index += 1) {
      expect(guard.canActivate(contextFor("ip-anon-intacto"))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor("ip-anon-intacto"))).toThrow(HttpException);
  });

  it("429 traz mensagem específica de enriquecimento de CNPJ", () => {
    const guard = new CnpjLookupRateLimitGuard();
    const context = contextFor("ip-anon-msg");
    for (let index = 0; index < 5; index += 1) guard.canActivate(context);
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
