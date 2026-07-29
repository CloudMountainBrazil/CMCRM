import type { Organization, Team, User } from "../types";

// Doc 05 §6.1 — Organização vendedora.
export const organization: Organization = {
  id: "org-cloudmountain",
  legalName: "CloudMountain Solutions Brasil Ltda.",
  displayName: "CloudMountain Solutions Brasil",
  country: "Brasil",
  language: "pt-BR",
  timezone: "America/Sao_Paulo",
  currency: "BRL",
  deploymentModel: "cloud",
  status: "ativa",
  activatedAt: "2026-01-12T00:00:00.000Z",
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
