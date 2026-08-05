import { describe, expect, it } from "vitest";
import { verifyCalendarChannelToken } from "../src/calendar/verifyChannelToken.js";

describe("calendar channel token verification", () => {
  const expected = "shared-secret-token-xyz";

  it("aceita quando o token recebido bate com o esperado", () => {
    expect(verifyCalendarChannelToken(expected, expected)).toBe(true);
  });

  it("rejeita quando o token recebido é diferente", () => {
    expect(verifyCalendarChannelToken("token-errado", expected)).toBe(false);
  });

  it("rejeita quando o token recebido está ausente", () => {
    expect(verifyCalendarChannelToken(undefined, expected)).toBe(false);
  });

  it("rejeita quando o esperado está vazio (canal nunca configurado)", () => {
    expect(verifyCalendarChannelToken(expected, "")).toBe(false);
  });

  it("rejeita tokens de comprimentos diferentes sem lançar exceção", () => {
    expect(verifyCalendarChannelToken("curto", expected)).toBe(false);
  });
});
