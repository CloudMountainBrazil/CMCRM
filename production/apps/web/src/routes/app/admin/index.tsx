import { createRoute } from "@tanstack/react-router";
import { AdminAiActionsPage } from "../../../pages/admin/AdminAiActionsPage.js";
import { AdminAiAgentCommunicationTestPage } from "../../../pages/admin/AdminAiAgentCommunicationTestPage.js";
import { AdminAiAutonomyPage } from "../../../pages/admin/AdminAiAutonomyPage.js";
import { AdminAiCredentialsPage } from "../../../pages/admin/AdminAiCredentialsPage.js";
import { AdminAiKnowledgePage } from "../../../pages/admin/AdminAiKnowledgePage.js";
import { AdminAiRunsPage } from "../../../pages/admin/AdminAiRunsPage.js";
import { AdminAiSkillsPage } from "../../../pages/admin/AdminAiSkillsPage.js";
import { AdminAuditPage } from "../../../pages/admin/AdminAuditPage.js";
import { AdminAuditTrailPage } from "../../../pages/admin/AdminAuditTrailPage.js";
import { AdminCommercialRulesPage } from "../../../pages/admin/AdminCommercialRulesPage.js";
import { AdminDuplicatesPage } from "../../../pages/admin/AdminDuplicatesPage.js";
import { AdminIntegrationsPage } from "../../../pages/admin/AdminIntegrationsPage.js";
import { AdminOrganizationPage } from "../../../pages/admin/AdminOrganizationPage.js";
import { AdminPipelinesPage } from "../../../pages/admin/AdminPipelinesPage.js";
import { AdminReadAiUnmatchedPage } from "../../../pages/admin/AdminReadAiUnmatchedPage.js";
import { AdminDataRetentionPage } from "../../../pages/admin/AdminDataRetentionPage.js";
import { AdminPrivacyPage } from "../../../pages/admin/AdminPrivacyPage.js";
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

/** Fase 22 (doc 12 §3/§6) — CRUD real de pipeline/etapas, só Administrador da Organização. */
export const adminPipelinesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/pipelines",
  component: AdminPipelinesPage,
});

/** Fase 7 do doc 14 — fila de resolução manual das reuniões do Read.ai sem casamento automático. */
export const adminReadAiUnmatchedRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/integrations/read-ai/unmatched",
  component: AdminReadAiUnmatchedPage,
});

// =============================================================================================
// Fase 10 (doc 10 §3) — as 8 rotas antes `StubPage` (doc 09 §2), agora com conteúdo real.
// =============================================================================================

export const adminAiSkillsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/skills",
  component: AdminAiSkillsPage,
});

export const adminAiKnowledgeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/knowledge",
  component: AdminAiKnowledgePage,
});

export const adminAiAutonomyRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/autonomy",
  component: AdminAiAutonomyPage,
});

export const adminAiCredentialsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/credentials",
  component: AdminAiCredentialsPage,
});

export const adminAiRunsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/runs",
  component: AdminAiRunsPage,
});

/** Fase 7 do doc 14 — "desfazer ação de IA" em um clique (ai_action_undo_log). */
export const adminAiActionsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/actions",
  component: AdminAiActionsPage,
});

export const adminPrivacyRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/privacy",
  component: AdminPrivacyPage,
});

export const adminAuditRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/audit",
  component: AdminAuditPage,
});

/** Fase 11 (doc 10 §3) — trilha de auditoria GERAL (empresas, oportunidades, propostas etc.), distinta de `adminAuditRoute` (Fase 10, auditoria de IA). */
export const adminAuditTrailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/audit-trail",
  component: AdminAuditTrailPage,
});

export const adminAiAgentCommunicationTestRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai/agents/communication/test",
  component: AdminAiAgentCommunicationTestPage,
});

/** Fase 1 do doc 14 — LGPD: política de retenção, pedidos de titular e exportação do tenant. */
export const adminDataRetentionRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/data-retention",
  component: AdminDataRetentionPage,
});

/** Fase 7 do doc 14 — deduplicação assistida de empresas/pessoas (candidatos, preview, merge reversível). */
export const adminDuplicatesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/duplicates",
  component: AdminDuplicatesPage,
});
