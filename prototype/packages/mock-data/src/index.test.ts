import { describe, expect, it } from "vitest";
import { DEFAULT_SCENARIO_ID, baseSnapshot, handlers, listScenarios, resolveSnapshot } from "./index";

describe("barrel público do pacote mock-data", () => {
  it("expõe fixtures, motor de cenários e handlers MSW", () => {
    expect(baseSnapshot.organization.displayName).toBe("CloudMountain Solutions Brasil");
    expect(listScenarios()).toHaveLength(16);
    expect(resolveSnapshot(DEFAULT_SCENARIO_ID).organization).toEqual(baseSnapshot.organization);
    expect(handlers.length).toBeGreaterThan(0);
  });
});
