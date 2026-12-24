import { apiGet, apiPatch, apiPublicGet, apiPublicPost, apiPut } from "./client.js";

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  country: string;
  timezone: string;
  currency: string;
  /**
   * Fase 3 (doc 14 §2, escopo 5): `discountApprovalThresholdPercent` SAIU do DTO da organização
   * — o teto de auto-aprovação virou o `maxPercent` da faixa automática de `approval_tiers`
   * (`GET /approval-tiers`, `listApprovalTiers()` abaixo). Estas são as configurações
   * operacionais que passaram a ter tela nesta fase.
   */
  locale: string;
  slaReassignThresholdDays: number;
  slaAlertThresholdDays: number;
  businessHours: Record<string, { start: string; end: string }>;
  businessDaysOnly: boolean;
  uploadMaxBytes: number;
  /** Fase 12 ampliada (11/08/2026): modelo HTML de assinatura de e-mail padrão (migration 0034) — placeholders `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/`{{empresa}}` substituídos no frontend ao montar o compose. Já sanitizado pelo servidor. */
  emailSignatureTemplate: string | null;
  /** Fase 8 (doc 14 §8.2, migration 0063) — se aprovação de desconto acima do teto é permitida nesta organização. Desligado, a fila só permite rejeitar, mesmo para o Administrador da Organização. */
  discountEscalationEnabled: boolean;
  /** U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — exceção à segregação: se quem solicitou a aprovação de desconto pode decidi-la. Default `false` (proibido). */
  discountSelfDecisionAllowed: boolean;
  created_at: string;
}

export interface BootstrapOrganizationPayload {
  admin: { nomeCompleto: string; email: string; senha: string };
  organization: {
    nomeExibicao: string;
    razaoSocial: string;
    cnpj: string;
    pais: string;
    fusoHorario: string;
    moeda: string;
  };
  teams: { nome: string }[];
}

export function getBootstrapStatus(): Promise<{ hasAnyOrganization: boolean }> {
  return apiPublicGet("/organizations/bootstrap-status");
}

export function bootstrapOrganization(
  payload: BootstrapOrganizationPayload,
): Promise<{ organizationId: string; slug: string }> {
  return apiPublicPost("/organizations/bootstrap", payload);
}

export function getMyOrganization(): Promise<OrganizationDto> {
  return apiGet("/organizations/me");
}

/** Fase 9 (doc 10 §3): só o Administrador da Organização edita (`OrgAdminGuard` no backend). */
export function updateApprovalSettings(payload: {
  discountApprovalThresholdPercent: number;
  /** Fase 8 (doc 14 §8.2) — omitido não muda o interruptor atual. */
  discountEscalationEnabled?: boolean;
  /** U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — omitido não muda o interruptor atual. */
  discountSelfDecisionAllowed?: boolean;
}): Promise<{
  id: string;
  discountApprovalThresholdPercent: string;
  discountEscalationEnabled: boolean;
  discountSelfDecisionAllowed: boolean;
}> {
  return apiPatch("/organizations/me/approval-settings", payload);
}

/** Renomear a organização (07/12/2026): só `org_admin` (`OrgAdminGuard` no backend); o `slug` não muda. */
export function updateOrganizationName(payload: {
  name: string;
}): Promise<{ id: string; name: string; slug: string }> {
  return apiPatch("/organizations/me/name", payload);
}

/** Fase 12 ampliada (11/08/2026): modelo de assinatura de e-mail padrão — só `org_admin` (`OrgAdminGuard` no backend). */
export function updateEmailSignatureTemplate(payload: {
  emailSignatureTemplate: string;
}): Promise<{ id: string; emailSignatureTemplate: string | null }> {
  return apiPatch("/organizations/me/email-signature-template", payload);
}

/**
 * Fase 3 (doc 14 §2, escopo 5) — faixas de alçada de aprovação. Substituem o teto único de
 * desconto: cada faixa diz até quanto vale, quem pode decidir nela (uma capacidade real) e em
 * quanto tempo.
 */
export interface ApprovalTierDto {
  level: number;
  minPercent: number;
  maxPercent: number;
  autoApprove: boolean;
  requiredCapability: string | null;
  deadlineHours: number | null;
}

export function listApprovalTiers(): Promise<ApprovalTierDto[]> {
  return apiGet("/approval-tiers");
}

export function replaceApprovalTiers(tiers: Omit<ApprovalTierDto, "level">[]): Promise<unknown> {
  return apiPut("/approval-tiers", { tiers });
}

export interface OperationalSettingsInput {
  slaAlertThresholdDays?: number;
  slaReassignThresholdDays?: number;
  businessDaysOnly?: boolean;
  uploadMaxBytes?: number;
  timezone?: string;
}

export function updateOperationalSettings(input: OperationalSettingsInput): Promise<unknown> {
  return apiPatch("/organizations/me/operational-settings", input);
}
