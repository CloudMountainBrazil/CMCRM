import { describe, expect, it } from "vitest";
import { dateOnlyToIsoBusinessNoon } from "./format.js";

describe("dateOnlyToIsoBusinessNoon", () => {
  // CMCRM-029 (QA E2E Fase 1, 08/11/2026): `new Date("2026-11-07").toISOString()` grava
  // meia-noite UTC, que em América/São Paulo (UTC-3) já é 06/11 às 21h — o prazo aparecia um
  // dia antes do informado. A conversão certa ancora em meio-dia no fuso do negócio.
  it("ancora em meio-dia de América/São Paulo, não em meia-noite UTC", () => {
    expect(dateOnlyToIsoBusinessNoon("2026-11-07")).toBe("2026-11-07T15:00:00.000Z");
  });

  it("o instante gravado exibe o MESMO dia informado quando lido de volta em América/São Paulo", () => {
    const iso = dateOnlyToIsoBusinessNoon("2026-11-07");
    const saoPauloDate = new Date(iso!).toLocaleDateString("en-CA", {
      timeZone: "America/Sao_Paulo",
    });
    expect(saoPauloDate).toBe("2026-11-07");
  });

  it("virada de ano", () => {
    expect(dateOnlyToIsoBusinessNoon("2026-01-01")).toBe("2026-01-01T15:00:00.000Z");
  });

  it("campo vazio não produz instante — vira undefined", () => {
    expect(dateOnlyToIsoBusinessNoon("")).toBeUndefined();
    expect(dateOnlyToIsoBusinessNoon("   ")).toBeUndefined();
  });
});
