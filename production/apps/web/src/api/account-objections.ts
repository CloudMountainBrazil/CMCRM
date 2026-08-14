import { apiGet, apiPatch } from "./client.js";

export type AccountObjectionSourceType = "reuniao" | "email" | "read_ai" | "manual";
export type AccountObjectionStatus = "aberta" | "resolvida" | "descartada";

export interface AccountObjectionDto {
  id: string;
  organizationId: string;
  companyId: string;
  opportunityId: string | null;
  sourceType: AccountObjectionSourceType;
  sourceMeetingId: string | null;
  sourceCommunicationId: string | null;
  text: string;
  status: AccountObjectionStatus;
  aiRunId: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Fase 7 do doc 14 — objeções REAIS da conta (`account_objections`), distintas do texto solto
 * dentro do JSON de análise de IA (`sections.conversation.objections`, `account-intelligence.ts`).
 */
export function listAccountObjections(companyId: string): Promise<AccountObjectionDto[]> {
  return apiGet(`/account-objections?companyId=${companyId}`);
}

export function updateAccountObjectionStatus(
  id: string,
  status: "resolvida" | "descartada",
): Promise<AccountObjectionDto> {
  return apiPatch(`/account-objections/${id}`, { status });
}
