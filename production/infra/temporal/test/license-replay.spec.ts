import { describe, expect, it } from "vitest";
import { licencaEhReplay } from "../src/platform/license-replay.js";

describe("licencaEhReplay: anti-replay da licença do CMSaaS", () => {
  it("primeiro boot (nada gravado): aceita", () => {
    expect(licencaEhReplay("2026-11-27T10:00:00.000Z", null)).toBe(false);
    expect(licencaEhReplay("2026-11-27T10:00:00.000Z", undefined)).toBe(false);
  });

  it("renovação normal (issued_at mais novo que o gravado): aceita", () => {
    expect(licencaEhReplay("2026-11-27T10:30:00.000Z", new Date("2026-11-27T10:00:00.000Z"))).toBe(false);
    expect(licencaEhReplay("2026-11-27T10:30:00.000Z", "2026-11-27T10:00:00.000Z")).toBe(false);
  });

  it("resposta repetida (issued_at igual): recusa — o CMSaaS assina um instante novo a cada pedido", () => {
    expect(licencaEhReplay("2026-11-27T10:00:00.000Z", new Date("2026-11-27T10:00:00.000Z"))).toBe(true);
  });

  it("resposta antiga reaplicada (issued_at anterior ao gravado): recusa", () => {
    expect(licencaEhReplay("2026-11-01T10:00:00.000Z", new Date("2026-11-27T10:00:00.000Z"))).toBe(true);
  });

  it("issued_at ilegível com licença gravada: recusa; gravado ilegível: aceita", () => {
    expect(licencaEhReplay("lixo", new Date("2026-11-27T10:00:00.000Z"))).toBe(true);
    expect(licencaEhReplay("2026-11-27T10:00:00.000Z", "lixo")).toBe(false);
  });
});
