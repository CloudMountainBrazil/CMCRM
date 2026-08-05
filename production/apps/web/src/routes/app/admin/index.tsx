import { createRoute } from "@tanstack/react-router";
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
