import type { BadgeVariant } from "design-system";

export const POTENTIAL_LABEL: Record<string, string> = {
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};
export const POTENTIAL_VARIANT: Record<string, BadgeVariant> = {
  alto: "success",
  medio: "warning",
  baixo: "inactive",
};

export function formatCurrencyBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}
