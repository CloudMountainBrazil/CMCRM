import { describe, expect, it } from "vitest";
import { isWatchRenewalDue, msUntilNextRenewal } from "spike-08-google-workspace/src/gmail/watchRenewal.js";
import { SUBSCRIPTION_RENEWAL_BUFFER_MS, MAX_SUBSCRIPTION_LIFETIME_MINUTES } from "../src/graph/subscriptions.js";

describe("temporização de renovação de subscription (função reaproveitada do Spike 8, buffer recalculado para o Graph)", () => {
  const now = new Date("2026-08-05T12:00:00Z");

  it("não considera renovação devida quando falta muito para expirar (dentro do ciclo de vida do Graph)", () => {
    const expiration = now.getTime() + 2 * 24 * 60 * 60 * 1000;
    expect(isWatchRenewalDue(expiration, now, SUBSCRIPTION_RENEWAL_BUFFER_MS)).toBe(false);
  });

  it("considera renovação devida dentro do buffer de 6h", () => {
    const expiration = now.getTime() + 2 * 60 * 60 * 1000;
    expect(isWatchRenewalDue(expiration, now, SUBSCRIPTION_RENEWAL_BUFFER_MS)).toBe(true);
  });

  it("considera renovação devida quando já expirou", () => {
    expect(isWatchRenewalDue(now.getTime() - 1000, now, SUBSCRIPTION_RENEWAL_BUFFER_MS)).toBe(true);
  });

  it("calcula o delay correto até a próxima renovação, no teto máximo de vida de uma subscription do Graph", () => {
    const expiration = now.getTime() + MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60 * 1000;
    const expectedDelay = MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60 * 1000 - SUBSCRIPTION_RENEWAL_BUFFER_MS;
    expect(msUntilNextRenewal(expiration, now, SUBSCRIPTION_RENEWAL_BUFFER_MS)).toBe(expectedDelay);
  });

  it("nunca retorna delay negativo, mesmo já vencido", () => {
    expect(msUntilNextRenewal(now.getTime() - 999_999, now, SUBSCRIPTION_RENEWAL_BUFFER_MS)).toBe(0);
  });

  it("o buffer do Graph é bem menor em termos absolutos que o do Spike 8 (Google), proporcional ao ciclo de vida bem mais curto", () => {
    expect(SUBSCRIPTION_RENEWAL_BUFFER_MS).toBeLessThan(24 * 60 * 60 * 1000);
    expect(SUBSCRIPTION_RENEWAL_BUFFER_MS).toBeGreaterThan(0);
  });
});
