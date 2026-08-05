import { describe, expect, it } from "vitest";
import { isWatchRenewalDue, msUntilNextRenewal, DEFAULT_RENEWAL_BUFFER_MS } from "../src/gmail/watchRenewal.js";

describe("watch renewal timing", () => {
  const now = new Date("2026-08-05T12:00:00Z");

  it("não considera renovação devida quando falta muito para expirar", () => {
    const expiration = now.getTime() + 3 * 24 * 60 * 60 * 1000;
    expect(isWatchRenewalDue(expiration, now)).toBe(false);
  });

  it("considera renovação devida dentro da margem de segurança", () => {
    const expiration = now.getTime() + 30 * 60 * 1000; // 30min, dentro do buffer padrão de 24h
    expect(isWatchRenewalDue(expiration, now)).toBe(true);
  });

  it("considera renovação devida quando já expirou", () => {
    expect(isWatchRenewalDue(now.getTime() - 1000, now)).toBe(true);
  });

  it("calcula o delay correto até a próxima renovação", () => {
    const expiration = now.getTime() + 2 * DEFAULT_RENEWAL_BUFFER_MS;
    expect(msUntilNextRenewal(expiration, now)).toBe(DEFAULT_RENEWAL_BUFFER_MS);
  });

  it("nunca retorna delay negativo, mesmo já vencido", () => {
    expect(msUntilNextRenewal(now.getTime() - 999_999, now)).toBe(0);
  });

  it("respeita um buffer customizado", () => {
    const customBuffer = 60 * 60 * 1000; // 1h
    const expiration = now.getTime() + 90 * 60 * 1000; // expira em 90min
    expect(isWatchRenewalDue(expiration, now, customBuffer)).toBe(false);
    expect(isWatchRenewalDue(expiration, now, 2 * customBuffer)).toBe(true);
  });
});
