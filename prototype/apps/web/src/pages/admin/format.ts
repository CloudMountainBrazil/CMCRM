import type { BadgeVariant } from "design-system";
import type { Agent, Integration, Team, User, UserJobRole } from "mock-data";

/** Rótulo de perfil de acesso a partir do `User.jobRole` real (doc 01 §13.2-13.6). */
const JOB_ROLE_LABEL: Record<UserJobRole, string> = {
  Executivo: "Executivo Comercial",
  Gestora: "Gestor Comercial",
  "Pré-vendas": "Pré-vendas",
  Administradora: "Administrador da Organização",
};

export function jobRoleLabel(jobRole: UserJobRole): string {
  return JOB_ROLE_LABEL[jobRole];
}

export interface BadgeInfo {
  label: string;
  variant: BadgeVariant;
}

export function userStatusBadge(user: User): BadgeInfo {
  return user.status === "convite-pendente" ? { label: "Convite pendente", variant: "warning" } : { label: "Ativo", variant: "success" };
}

/**
 * "Equipe" da tabela de Usuários: `teamId` quando o usuário é membro de uma
 * equipe; "Todas as equipes" quando é gestor de uma ou mais (ex. Renata
 * Souza, que não tem `teamId` próprio — gestora das 3 equipes reais do
 * dataset, `organization.ts`); "—" nos demais casos (ex. Fernanda,
 * Administradora sem vínculo de equipe).
 */
export function teamLabelForUser(user: User, teams: Team[]): string {
  const own = teams.find((team) => team.id === user.teamId);
  if (own) return own.name;
  const managed = teams.filter((team) => team.managerUserId === user.id);
  if (managed.length > 0) return "Todas as equipes";
  return "—";
}

export function teamMemberCount(team: Team, users: User[]): number {
  return users.filter((user) => user.teamId === team.id).length;
}

export type IntegrationBadgeStatus = "saudavel" | "atencao" | "erro" | "nao-configurada";

/**
 * Deriva o estado visual (doc 05 §13: saudável/atenção/erro) a partir de
 * `Integration.status` + `warningExpiresInDays` — sem precisar de um 4º
 * valor no tipo `IntegrationStatus` (Fase 11, ver `fixtures/agents.ts`).
 */
export function integrationBadgeStatus(integration: Integration): IntegrationBadgeStatus {
  if (integration.status === "erro") return "erro";
  if (integration.status === "desconectada") return "nao-configurada";
  if (integration.warningExpiresInDays !== undefined) return "atencao";
  return "saudavel";
}

export function integrationBadge(integration: Integration): BadgeInfo {
  const status = integrationBadgeStatus(integration);
  if (status === "erro") return { label: "Erro", variant: "danger" };
  if (status === "atencao") return { label: "Atenção", variant: "warning" };
  if (status === "nao-configurada") return { label: "Não configurado", variant: "inactive" };
  return { label: "Saudável", variant: "success" };
}

export function formatDateBR(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });
}

export function formatSyncLabel(lastSyncAt: string | undefined): string {
  if (!lastSyncAt) return "nunca sincronizado";
  return `última sincronização em ${formatDateBR(lastSyncAt)}`;
}

/**
 * Moeda com centavos sempre visíveis (Fase 12, IA → Visão geral/editor de
 * agente) — diferente de `formatCurrencyBRL` (today/format.ts), que
 * abrevia valores grandes de pipeline em "mil"/"M"; aqui os valores são
 * pequenos e a precisão em centavos importa (ex. "R$ 0,08" por execução).
 */
export function formatCurrencyBRLPrecise(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Estado do agente (doc 05 §13: rascunho/publicado/teste). */
export function agentStatusBadge(agent: Agent): BadgeInfo {
  if (agent.status === "publicado") return { label: "Publicado", variant: "success" };
  if (agent.status === "teste") return { label: "Teste", variant: "warning" };
  return { label: "Rascunho", variant: "inactive" };
}
