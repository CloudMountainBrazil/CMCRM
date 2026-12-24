import { describe, expect, it } from "vitest";
import {
  condicaoBemFormada,
  diaNoFuso,
  evaluateAutomationCondition,
  type AutomationCondition,
} from "../../src/modules/automations/automation-condition.js";

const passa = (op: string, valor: string | null, hoje: string, dias?: number) =>
  evaluateAutomationCondition(
    { field: "d", op, value: dias } as AutomationCondition,
    { d: valor },
    hoje,
  );

describe("data que anda", () => {
  it("o dia do disparo é o do fuso da empresa (virada do dia)", () => {
    const instante = new Date("2027-01-01T01:30:00Z");
    expect(diaNoFuso(instante, "UTC")).toBe("2027-01-01");
    expect(diaNoFuso(instante, "America/Sao_Paulo")).toBe("2026-12-31");
    const vence = "2026-12-31";
    expect(passa("today", vence, diaNoFuso(instante, "America/Sao_Paulo"))).toBe(true);
    expect(passa("today", vence, diaNoFuso(instante, "UTC"))).toBe(false);
    expect(passa("this_month", vence, diaNoFuso(instante, "America/Sao_Paulo"))).toBe(true);
    expect(passa("this_month", vence, diaNoFuso(instante, "UTC"))).toBe(false);
  });

  it.each([
    ["next_days", "2026-12-23", 7, true],
    ["next_days", "2026-12-30", 7, true],
    ["next_days", "2026-12-31", 7, false],
    ["next_days", "2026-12-22", 7, false],
    ["older_than_days", "2026-11-22", 30, true],
    ["older_than_days", "2026-11-23", 30, false],
  ] as const)("%s: %s com %i dias → %s", (op, data, dias, esperado) => {
    expect(passa(op, data, "2026-12-23", dias)).toBe(esperado);
  });

  it("a semana vai de segunda a domingo; campo vazio não passa em nenhuma", () => {
    // 2026-12-23 é quarta: a semana é de 21 a 27
    expect(passa("this_week", "2026-12-21", "2026-12-23")).toBe(true);
    expect(passa("this_week", "2026-12-27", "2026-12-23")).toBe(true);
    expect(passa("this_week", "2026-12-20", "2026-12-23")).toBe(false);
    expect(passa("this_week", "2026-12-28", "2026-12-23")).toBe(false);
    for (const op of ["today", "this_week", "this_month", "next_days", "older_than_days"]) {
      expect(passa(op, null, "2026-12-23", 3)).toBe(false);
    }
  });

  it("quantidade de dias precisa ser inteira de 0 a 3650", () => {
    const bem = (value: unknown) => condicaoBemFormada({ field: "d", op: "next_days", value });
    expect([0, 7, 3650].map(bem)).toEqual([true, true, true]);
    expect([-1, 1.5, "7", 4000, undefined].map(bem)).toEqual([false, false, false, false, false]);
  });
});
