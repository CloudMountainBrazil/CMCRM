import { describe, expect, it } from "vitest";
import { decideDeltaSyncStrategy, isResyncRequiredError } from "../src/graph/delta.js";

describe("detecção do sinal de resync do Graph (410 Gone + resyncRequired, distinto do 404 do Gmail)", () => {
  it("detecta 410 Gone com error.code resyncRequired", () => {
    expect(isResyncRequiredError(410, "resyncRequired")).toBe(true);
  });

  it("não detecta 410 Gone com outro código de erro", () => {
    expect(isResyncRequiredError(410, "outroCodigo")).toBe(false);
  });

  it("não detecta 410 Gone sem código de erro", () => {
    expect(isResyncRequiredError(410, undefined)).toBe(false);
  });

  it("não confunde com o sinal do Gmail (404) — Graph e Gmail usam status HTTP diferentes para o mesmo tipo de evento", () => {
    expect(isResyncRequiredError(404, "resyncRequired")).toBe(false);
  });
});

describe("decisão de estratégia de sync (delta)", () => {
  it("resyncRequired força full-resync", () => {
    expect(decideDeltaSyncStrategy({ resyncRequired: true, consecutiveIncrementalFailures: 0 })).toBe("full-resync");
  });

  it("3 falhas consecutivas forçam full-resync por precaução, mesmo sem resyncRequired explícito", () => {
    expect(decideDeltaSyncStrategy({ resyncRequired: false, consecutiveIncrementalFailures: 3 })).toBe("full-resync");
  });

  it("menos de 3 falhas e sem resyncRequired mantém incremental", () => {
    expect(decideDeltaSyncStrategy({ resyncRequired: false, consecutiveIncrementalFailures: 2 })).toBe("incremental");
  });
});
