import type { BadgeVariant } from "design-system";
import type { CompanyDetailDto, CompanyListItemDto } from "../../api/companies.js";

export function formatLastInteraction(iso: string | null | undefined): string {
  if (!iso) return "—";
  const days = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000)),
  );
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  return `${days} dias atrás`;
}

export function segmentLabel(company: CompanyListItemDto | CompanyDetailDto): string {
  return company.segment ?? company.sector ?? "—";
}

export function companyStatusBadge(company: CompanyListItemDto | CompanyDetailDto): {
  variant: BadgeVariant;
  label: string;
} {
  const label = company.relationshipStatus || company.type;
  if (company.type === "inativa") return { variant: "inactive", label };
  if (company.type === "cliente") return { variant: "success", label };
  return { variant: "warning", label };
}
