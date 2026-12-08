import { describe, expect, it, vi } from "vitest";

vi.mock("../../api/audit.js", () => ({ listAuditLog: vi.fn() }));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { summarizeChanges, formatFieldValue } = await import("./AdminAuditTrailPage.js");
const { formatCurrencyExactBRL } = await import("../../shared/currency.js");

/** K-CRM-D2: o "O que mudou" mostra dinheiro, percentual e data em pt-BR — a mesma forma da
 * trilha de valor da oportunidade —, nunca o número cru do banco (`18000.5`). */
describe("trilha de auditoria: valores em pt-BR no 'O que mudou'", () => {
  const brl = (n: number) => formatCurrencyExactBRL(n).replace(/\s/g, " ");
  const norm = (s: string) => s.replace(/\s/g, " ");

  it("valor monetário: 18000.5 → 21500.75 vira R$ 18.000,50 → R$ 21.500,75", () => {
    const { summary, title } = summarizeChanges({
      old: { value: 18000.5 },
      new: { value: 21500.75 },
    });
    expect(norm(summary)).toContain("Valor: R$ 18.000,50 → R$ 21.500,75");
    expect(norm(title)).toBe(`Valor: ${brl(18000.5)} → ${brl(21500.75)}`);
  });

  it("valor monetário em texto numérico (numeric do banco) e moeda da linha", () => {
    expect(norm(formatFieldValue("value", "18000.50"))).toBe("R$ 18.000,50");
    expect(norm(formatFieldValue("unit_price", "10.5", "USD"))).toContain("10,50");
  });

  it("percentual em pt-BR", () => {
    const { title } = summarizeChanges({
      old: { discount_percent: "10", probability: 25 },
      new: { discount_percent: "12.5", probability: 40 },
    });
    expect(norm(title)).toContain("10% → 12,50%");
    expect(norm(title)).toContain("25% → 40%");
  });

  it("data em pt-BR e número com separador de milhar", () => {
    expect(formatFieldValue("expected_close_date", "2026-01-15")).toMatch(/15\/01\/2026/);
    expect(formatFieldValue("quantity", 1284930)).toBe("1.284.930");
    expect(formatFieldValue("quantity", 1.5)).toBe("1,5");
  });
});
