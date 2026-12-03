import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { RefreshRateLimitGuard } from "../../src/modules/auth/refresh-rate-limit.guard.js";

/** AUD6 — `POST /auth/refresh` é público; sem teto, o reuso de token antigo enche o audit do tenant. */
function contextFor(ip: string, refreshToken?: unknown) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ ip, body: { refreshToken } }) }),
  } as never;
}

describe("RefreshRateLimitGuard (AUD6)", () => {
  it("recusa com 429 a partir da 6ª apresentação do MESMO token na janela", () => {
    const guard = new RefreshRateLimitGuard();
    for (let i = 0; i < 5; i += 1)
      expect(guard.canActivate(contextFor("ip-r-a", "tok-a"))).toBe(true);
    expect(() => guard.canActivate(contextFor("ip-r-a", "tok-a"))).toThrow(HttpException);
  });

  it("tokens diferentes do mesmo IP têm balde próprio, até o teto do IP (30)", () => {
    const guard = new RefreshRateLimitGuard();
    for (let i = 0; i < 30; i += 1) {
      expect(guard.canActivate(contextFor("ip-r-b", `tok-${i}`))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor("ip-r-b", "tok-novo"))).toThrow(HttpException);
    expect(guard.canActivate(contextFor("ip-r-c", "tok-novo"))).toBe(true);
  });

  it("corpo sem refreshToken string só consome o balde do IP, sem lançar", () => {
    const guard = new RefreshRateLimitGuard();
    expect(guard.canActivate(contextFor("ip-r-d", undefined))).toBe(true);
    expect(guard.canActivate(contextFor("ip-r-d", 123))).toBe(true);
  });
});
