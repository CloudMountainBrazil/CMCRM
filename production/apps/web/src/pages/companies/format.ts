import type { CompanyDetailDto, CompanyListItemDto } from "../../api/companies.js";

/** Mesmo vocabulário de `CompaniesPage`/`CreateCompanyDialog`: tipo local, sem o pacote. */
type BadgeVariant = "success" | "warning" | "inactive";

import { TIPO_DE_EMPRESA_LABEL } from "../../shared/rotulos.js";

export { formatRelativeDays as formatLastInteraction } from "../../shared/datetime.js";

export function segmentLabel(company: CompanyListItemDto | CompanyDetailDto): string {
  return company.segment ?? company.sector ?? "—";
}

export function companyStatusBadge(company: CompanyListItemDto | CompanyDetailDto): {
  variant: BadgeVariant;
  label: string;
} {
  // "Relacionamento" é texto livre; quando repete o código do tipo, sai em português.
  const bruto = company.relationshipStatus || company.type;
  const label = TIPO_DE_EMPRESA_LABEL[bruto] ?? bruto;
  if (company.type === "inativa") return { variant: "inactive", label };
  if (company.type === "cliente") return { variant: "success", label };
  return { variant: "warning", label };
}
