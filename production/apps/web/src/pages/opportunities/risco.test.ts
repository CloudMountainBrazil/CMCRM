import { describe, expect, it } from "vitest";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import { opportunityRiskLevel } from "./format.js";

const com = (riskSeverity: OpportunityListItemDto["riskSeverity"]) =>
  opportunityRiskLevel({ riskSeverity, risks: [], probability: 90 } as never);

describe("selo de risco usa a regra do contador", () => {
  it("qualquer alerta conta, mesmo sem risco declarado", () => {
    expect([com("medio"), com("alto"), com("critico")]).toEqual(["atencao", "alto", "alto"]);
    expect([com("baixo"), com(null)]).toEqual(["baixo", "none"]);
  });
});
