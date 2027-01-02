import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export interface StakeholderDto {
  id: string;
  opportunityId: string;
  personId: string;
  personName: string;
  personTitle: string | null;
  role: string | null;
  influence: string | null;
  interest: string | null;
  stance: string | null;
  reportsToPersonId: string | null;
  reportsToPersonName: string | null;
  confirmedByUserId: string | null;
  confirmedByUserName: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Candidato: contato já cadastrado na empresa da oportunidade, AINDA não confirmado como
 * stakeholder desta oportunidade. `suggested*` vem do cadastro da pessoa a nível de EMPRESA
 * (`people.influence`/`decision_role`/`stance`, alguns preenchidos por agente de IA) — sugestão
 * de leitura, nunca gravada sozinha; só entra de fato ao confirmar.
 */
export interface StakeholderCandidateDto {
  personId: string;
  personName: string;
  personTitle: string | null;
  companyDepartment: string | null;
  partnerQualification?: string | null;
  partnerQualificationSource?: string | null;
  partnerQualificationAt?: string | null;
  suggestedInfluence: string | null;
  suggestedRole: string | null;
  suggestedStance: string | null;
}

export interface ConfirmStakeholderPayload {
  personId: string;
  role?: string | null;
  influence?: string | null;
  interest?: string | null;
  stance?: string | null;
  reportsToPersonId?: string | null;
}

/** CRM-CNPJ — `null` apaga o campo (esvaziar na tela); omitido = não mexe. */
export type UpdateStakeholderPayload = Partial<Omit<ConfirmStakeholderPayload, "personId">>;

export function listStakeholders(opportunityId: string): Promise<StakeholderDto[]> {
  return apiGet(`/stakeholders?opportunityId=${opportunityId}`);
}

export function listStakeholderCandidates(
  opportunityId: string,
): Promise<StakeholderCandidateDto[]> {
  return apiGet(`/stakeholders/candidates?opportunityId=${opportunityId}`);
}

export function confirmStakeholder(
  opportunityId: string,
  payload: ConfirmStakeholderPayload,
  chave?: string,
): Promise<StakeholderDto> {
  return apiPost(`/stakeholders?opportunityId=${opportunityId}`, payload, chave);
}

export function updateStakeholder(
  opportunityId: string,
  id: string,
  payload: UpdateStakeholderPayload,
): Promise<StakeholderDto> {
  return apiPatch(`/stakeholders/${id}?opportunityId=${opportunityId}`, payload);
}

export function removeStakeholder(opportunityId: string, id: string): Promise<{ removed: true }> {
  return apiDelete(`/stakeholders/${id}?opportunityId=${opportunityId}`);
}
