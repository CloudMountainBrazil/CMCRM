import type { AccessProfile, Organization, Subscription, Team, User } from "../types";

// Doc 05 §6.1 — Organização vendedora.
export const organization: Organization = {
  id: "org-cloudmountain",
  legalName: "CloudMountain Solutions Brasil Ltda.",
  displayName: "CloudMountain Solutions Brasil",
  taxId: "12.345.678/0001-90",
  country: "Brasil",
  language: "pt-BR",
  timezone: "America/Sao_Paulo",
  currency: "BRL",
  deploymentModel: "cloud",
  status: "ativa",
  activatedAt: "2026-01-12T00:00:00.000Z",
};

// Assinatura/contrato — dado do CMSaaS, somente leitura (Fase 11, doc 07 §2.17).
export const subscription: Subscription = {
  plan: "Enterprise",
  renewalDate: "2027-01-15T00:00:00.000Z",
  seatsLimit: 25,
  seatsUsed: 10,
};

export const teams: Team[] = [
  { id: "team-enterprise", name: "Enterprise", managerUserId: "user-renata" },
  { id: "team-govinfra", name: "Governo e Infraestrutura", managerUserId: "user-renata" },
  { id: "team-presales", name: "Pré-vendas", managerUserId: "user-renata" },
];

export const users: User[] = [
  {
    id: "user-alvaro",
    name: "Álvaro Sakae",
    jobRole: "Executivo",
    teamId: "team-enterprise",
    email: "alvaro.sakae@cloudmountain.com.br",
    avatarInitials: "AS",
  },
  {
    id: "user-marina",
    name: "Marina Costa",
    jobRole: "Executivo",
    teamId: "team-enterprise",
    email: "marina.costa@cloudmountain.com.br",
    avatarInitials: "MC",
  },
  {
    id: "user-bruno",
    name: "Bruno Lima",
    jobRole: "Executivo",
    teamId: "team-govinfra",
    email: "bruno.lima@cloudmountain.com.br",
    avatarInitials: "BL",
    // Doc 07 §2.16 (wireframe `administracao-setup-v1.html`): único usuário com convite pendente.
    status: "convite-pendente",
  },
  {
    id: "user-renata",
    name: "Renata Souza",
    jobRole: "Gestora",
    email: "renata.souza@cloudmountain.com.br",
    avatarInitials: "RS",
  },
  {
    id: "user-camila",
    name: "Camila Alves",
    jobRole: "Pré-vendas",
    teamId: "team-presales",
    email: "camila.alves@cloudmountain.com.br",
    avatarInitials: "CA",
  },
  {
    id: "user-fernanda",
    name: "Fernanda Rocha",
    jobRole: "Administradora",
    email: "fernanda.rocha@cloudmountain.com.br",
    avatarInitials: "FR",
  },
];

/**
 * Perfis de acesso (Fase 11, doc 07 §2.17) — vocabulário real de
 * `CMCRM_01_CONCEITO...§13.3-13.6` (Gestor Comercial, Executivo Comercial,
 * Pré-vendas, Visualizador; "Administrador da Organização", §13.2, não
 * aparece como perfil editável, mesmo recorte do wireframe). O perfil
 * "Executivo Comercial" reproduz literalmente as 6 linhas do wireframe
 * (`design/administracao-setup-v1.html`); os demais três foram derivados
 * das listas de capacidades do doc 01 para as mesmas 6 categorias.
 */
export const accessProfiles: AccessProfile[] = [
  {
    id: "profile-executivo-comercial",
    name: "Executivo Comercial",
    jobRole: "Executivo",
    permissions: [
      { category: "Empresas e Pessoas (permitidas)", level: "Ver, criar, editar" },
      { category: "Oportunidades", level: "Ver, criar, editar" },
      { category: "Valores e margens", level: "Somente as próprias" },
      { category: "Relatórios", level: "Sem acesso", restricted: true },
      { category: "Administração", level: "Sem acesso", restricted: true },
      { category: "Aprovar ações de IA", level: "Apenas das próprias contas" },
    ],
  },
  {
    id: "profile-gestor-comercial",
    name: "Gestor Comercial",
    jobRole: "Gestora",
    permissions: [
      { category: "Empresas e Pessoas (permitidas)", level: "Ver, criar, editar (equipe)" },
      { category: "Oportunidades", level: "Ver, criar, editar (equipe)" },
      { category: "Valores e margens", level: "Ver e editar (equipe)" },
      { category: "Relatórios", level: "Ver (equipe)" },
      { category: "Administração", level: "Usuários e pipelines da equipe" },
      { category: "Aprovar ações de IA", level: "Da equipe" },
    ],
  },
  {
    id: "profile-pre-vendas",
    name: "Pré-vendas",
    jobRole: "Pré-vendas",
    permissions: [
      { category: "Empresas e Pessoas (permitidas)", level: "Ver (vinculadas)" },
      { category: "Oportunidades", level: "Ver e editar (vinculadas)" },
      { category: "Valores e margens", level: "Sem acesso", restricted: true },
      { category: "Relatórios", level: "Sem acesso", restricted: true },
      { category: "Administração", level: "Sem acesso", restricted: true },
      { category: "Aprovar ações de IA", level: "Sem acesso", restricted: true },
    ],
  },
  {
    id: "profile-visualizador",
    name: "Visualizador",
    permissions: [
      { category: "Empresas e Pessoas (permitidas)", level: "Somente leitura" },
      { category: "Oportunidades", level: "Somente leitura" },
      { category: "Valores e margens", level: "Somente leitura" },
      { category: "Relatórios", level: "Somente leitura" },
      { category: "Administração", level: "Sem acesso", restricted: true },
      { category: "Aprovar ações de IA", level: "Sem acesso", restricted: true },
    ],
  },
];
