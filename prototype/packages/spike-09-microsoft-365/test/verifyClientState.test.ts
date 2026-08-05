import { describe, expect, it } from "vitest";
import { verifyClientState } from "../src/graph/verifyClientState.js";

describe("verificação do clientState do Graph (reaproveita verifyCalendarChannelToken do Spike 8)", () => {
  const expected = "shared-secret-clientstate-xyz";

  it("aceita o clientState correto", () => {
    expect(verifyClientState(expected, expected)).toBe(true);
  });

  it("rejeita um clientState diferente", () => {
    expect(verifyClientState("outro-valor", expected)).toBe(false);
  });

  it("rejeita quando o clientState recebido está ausente", () => {
    expect(verifyClientState(undefined, expected)).toBe(false);
  });

  it("rejeita quando o comprimento difere (evita comparação insegura)", () => {
    expect(verifyClientState("curto", expected)).toBe(false);
  });
});
