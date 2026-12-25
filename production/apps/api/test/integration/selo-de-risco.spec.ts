import { describe, expect, it } from "vitest";
import { comRisco } from "../../src/modules/opportunities/risco.interceptor.js";

describe("toda oportunidade lida leva a severidade do contador", () => {
  const base = {
    nextAction: null,
    expectedCloseDate: null,
    lastContactAt: null,
    ownerUserId: "u",
    risks: [],
    stageChangedAt: null,
  };

  it("aberta sem próxima ação e sem data está em risco; fechada não tem severidade", () => {
    const [aberta, ganha] = comRisco([
      { ...base, status: "aberta" },
      { ...base, status: "ganha" },
    ]) as Array<{ riskSeverity: string | null }>;
    expect(aberta?.riskSeverity).toBe("medio");
    expect(ganha?.riskSeverity).toBeNull();
  });
});
