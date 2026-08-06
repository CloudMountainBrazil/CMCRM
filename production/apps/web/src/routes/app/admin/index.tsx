import { createRoute } from "@tanstack/react-router";
import { AdminCommercialRulesPage } from "../../../pages/admin/AdminCommercialRulesPage.js";
import { AdminIntegrationsPage } from "../../../pages/admin/AdminIntegrationsPage.js";
import { AdminOrganizationPage } from "../../../pages/admin/AdminOrganizationPage.js";
import { AdminUsersPage } from "../../../pages/admin/AdminUsersPage.js";
import { appRoute } from "../shell.js";

export const adminOrganizationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/organization",
  component: AdminOrganizationPage,
});

export const adminUsersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/users",
  component: () => <AdminUsersPage initialTab="lista" />,
});

/** Reaproveita a mesma tela de Usuários com a aba "Equipes" pré-selecionada (doc 10 §2 item 7, mesmo padrão do protótipo). */
export const adminTeamsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/teams",
  component: () => <AdminUsersPage initialTab="equipes" />,
});

/** Fase 7 (doc 10 §3) — Google Workspace/Microsoft 365 real. */
export const adminIntegrationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/integrations",
  component: AdminIntegrationsPage,
});

/** Fase 9 (doc 10 §3/§6) — limite real de desconto sem escalonamento, editável só pelo Administrador da Organização. */
export const adminCommercialRulesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/commercial-rules",
  component: AdminCommercialRulesPage,
});
