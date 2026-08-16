import type { BadgeVariant } from "design-system";
import type { CompanyDetailDto, CompanyListItemDto } from "../../api/companies.js";

export { formatRelativeDays as formatLastInteraction } from "../../shared/datetime.js";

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
