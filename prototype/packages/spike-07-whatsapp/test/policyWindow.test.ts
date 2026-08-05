import { describe, expect, it } from "vitest";
import { checkOutboundMessagePolicy, isWithinCustomerServiceWindow } from "../src/policy/window.js";

describe("policy window", () => {
  it("considera a janela aberta antes de 24h", () => {
    const now = new Date("2026-08-05T12:00:00Z");
    const lastInbound = new Date("2026-08-05T00:00:00Z");
    expect(isWithinCustomerServiceWindow(lastInbound, now)).toBe(true);
  });

  it("considera a janela fechada depois de 24h", () => {
    const now = new Date("2026-08-06T00:00:01Z");
    const lastInbound = new Date("2026-08-05T00:00:00Z");
    expect(isWithinCustomerServiceWindow(lastInbound, now)).toBe(false);
  });

  it("bloqueia qualquer envio sem opt-in, mesmo template", () => {
    const result = checkOutboundMessagePolicy({ messageType: "template", hasOptIn: false, lastInboundMessageAt: null });
    expect(result.allowed).toBe(false);
  });

  it("permite template fora da janela de 24h, com opt-in", () => {
    const result = checkOutboundMessagePolicy({ messageType: "template", hasOptIn: true, lastInboundMessageAt: null });
    expect(result.allowed).toBe(true);
  });

  it("bloqueia mensagem de sessão livre fora da janela", () => {
    const now = new Date("2026-08-06T01:00:00Z");
    const result = checkOutboundMessagePolicy({
      messageType: "session",
      hasOptIn: true,
      lastInboundMessageAt: new Date("2026-08-05T00:00:00Z"),
      now,
    });
    expect(result.allowed).toBe(false);
  });

  it("permite mensagem de sessão livre dentro da janela", () => {
    const now = new Date("2026-08-05T12:00:00Z");
    const result = checkOutboundMessagePolicy({
      messageType: "session",
      hasOptIn: true,
      lastInboundMessageAt: new Date("2026-08-05T00:00:00Z"),
      now,
    });
    expect(result.allowed).toBe(true);
  });
});
