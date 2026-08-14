import { apiGet, apiPatch, apiPut, apiPublicGet, apiPublicPost } from "./client.js";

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
  /** Fase 5 (doc 10 §3): wiring real BYO do WhatsApp Cloud API — presença (não null/vazio) é o sinal real já existente de "organização configurou WhatsApp", reaproveitado pela Fase 11.4 Parte C para o gate do item de nav "Mensagens" (o backend já retornava este campo em `GET /organizations/me`, só não estava tipado no frontend). */
  whatsappPhoneNumberId: string | null;
  whatsappBusinessAccountId: string | null;
  /** Fase 12 ampliada (11/08/2026): modelo HTML de assinatura de e-mail padrão (migration 0034) — placeholders `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/`{{empresa}}` substituídos no frontend ao montar o compose. Já sanitizado pelo servidor. */
  emailSignatureTemplate: string | null;
  /** Fase 8 (doc 14 §8.2, migration 0063) — se aprovação de desconto acima do teto é permitida nesta organização. Desligado, a fila só permite rejeitar, mesmo para o Administrador da Organização. */
  discountEscalationEnabled: boolean;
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
}): Promise<{
  id: string;
  discountApprovalThresholdPercent: string;
  discountEscalationEnabled: boolean;
}> {
  return apiPatch("/organizations/me/approval-settings", payload);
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

export function replaceApprovalTiers(
  tiers: Array<Omit<ApprovalTierDto, "level">>,
): Promise<ApprovalTierDto[]> {
  return apiPut("/approval-tiers", { tiers });
}

/**
 * Fase 3 (doc 14 §2, escopo 3 / decisão D10) — **o chamador que faltava.** Este endpoint existe no
 * backend desde a Fase 5 (`PATCH /organizations/me/whatsapp-config`) e nenhuma tela o chamava, por
 * isso `whatsappConfigured` nunca virava true pela interface e o item de menu "Mensagens" — que já
 * tinha gate — era inalcançável na prática.
 *
 * `phone_number_id` é o dado mínimo: é por ele que o webhook de entrada descobre a qual
 * organização pertence uma mensagem recebida. Sem ele, mensagem que chega é descartada.
 */
export function updateWhatsappConfig(payload: {
  whatsappPhoneNumberId?: string;
  whatsappBusinessAccountId?: string;
}): Promise<{
  id: string;
  whatsappPhoneNumberId: string | null;
  whatsappBusinessAccountId: string | null;
}> {
  return apiPatch("/organizations/me/whatsapp-config", payload);
}
