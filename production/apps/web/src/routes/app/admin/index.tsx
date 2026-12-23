import { createRoute, lazyRouteComponent, redirect } from "@tanstack/react-router";
import { AdminIndexPage } from "../../../pages/admin/AdminIndexPage.js";
import { GuardaAdmin } from "../../../pages/admin/GuardaAdmin.js";
import { appRoute } from "../shell.js";

/**
 * CRM-F (G-01) — pai pathless de TODA rota de Administração: a guarda decide pela capacidade da
 * seção antes de a página montar. As URLs não mudam (`/app/admin/...`).
 */
export const adminGuardaRoute = createRoute({
  getParentRoute: () => appRoute,
  id: "admin-guarda",
  component: GuardaAdmin,
});

/**
 * CRM-ADM (HML58) — `/app/admin` exato: abre a primeira tela da Administração que o perfil usa.
 * Irmã da guarda (não filha): a decisão de acesso é do próprio índice — ver `AdminIndexPage`.
 */
export const adminIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin",
  component: AdminIndexPage,
});

const LazyAdminAiActionsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiActionsPage.js"),
  "AdminAiActionsPage",
);
const LazyAdminAiAgentCommunicationTestPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiAgentCommunicationTestPage.js"),
  "AdminAiAgentCommunicationTestPage",
);
const LazyAdminAiAutonomyPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiAutonomyPage.js"),
  "AdminAiAutonomyPage",
);
const LazyAdminAiUsagePage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiUsagePage.js"),
  "AdminAiUsagePage",
);
const LazyAdminAiKnowledgePage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiKnowledgePage.js"),
  "AdminAiKnowledgePage",
);
const LazyAdminAiRunsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiRunsPage.js"),
  "AdminAiRunsPage",
);
const LazyAdminAiSkillsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAiSkillsPage.js"),
  "AdminAiSkillsPage",
);
const LazyAdminAuditPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAuditPage.js"),
  "AdminAuditPage",
);
const LazyAdminAuditTrailPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAuditTrailPage.js"),
  "AdminAuditTrailPage",
);
const LazyAdminCustomFieldsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminCustomFieldsPage.js"),
  "AdminCustomFieldsPage",
);
const LazyAdminVerticalsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminVerticalsPage.js"),
  "AdminVerticalsPage",
);
const LazyAdminAutomationsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminAutomationsPage.js"),
  "AdminAutomationsPage",
);
const LazyAdminCommercialRulesPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminCommercialRulesPage.js"),
  "AdminCommercialRulesPage",
);
const LazyAdminDuplicatesPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminDuplicatesPage.js"),
  "AdminDuplicatesPage",
);
const LazyAdminIntegrationsPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminIntegrationsPage.js"),
  "AdminIntegrationsPage",
);
const LazyAdminOrganizationPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminOrganizationPage.js"),
  "AdminOrganizationPage",
);
const LazyAdminPipelinesPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminPipelinesPage.js"),
  "AdminPipelinesPage",
);
const LazyAdminReadAiUnmatchedPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminReadAiUnmatchedPage.js"),
  "AdminReadAiUnmatchedPage",
);
const LazyAdminDataRetentionPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminDataRetentionPage.js"),
  "AdminDataRetentionPage",
);
const LazyAdminPrivacyPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminPrivacyPage.js"),
  "AdminPrivacyPage",
);
const LazyAdminUsersPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminUsersPage.js"),
  "AdminUsersPage",
);

const LazyAdminUpdatesPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminUpdatesPage.js"),
  "AdminUpdatesPage",
);
const LazyAdminSubscriptionPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminSubscriptionPage.js"),
  "AdminSubscriptionPage",
);

const LazyAdminSystemHealthPage = lazyRouteComponent(
  () => import("../../../pages/admin/AdminSystemHealthPage.js"),
  "AdminSystemHealthPage",
);

export const adminOrganizationRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/organization",
  component: LazyAdminOrganizationPage,
});

/** Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.3) — tudo o que vem do CMSaaS. */
export const adminSubscriptionRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/subscription",
  component: LazyAdminSubscriptionPage,
});

/** F11 (01/09/2026) - CPU/memória/disco/serviços deste processo. */
export const adminSystemHealthRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/system-health",
  component: LazyAdminSystemHealthPage,
});

/** Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8) — Sistema de Atualização de Produção. */
export const adminUpdatesRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/updates",
  component: LazyAdminUpdatesPage,
});

export const adminUsersRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/users",
  component: () => <LazyAdminUsersPage initialTab="lista" />,
});

/** Reaproveita a mesma tela de Usuários com a aba "Equipes" pré-selecionada (doc 10 §2 item 7, mesmo padrão do protótipo). */
export const adminTeamsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/teams",
  component: () => <LazyAdminUsersPage initialTab="equipes" />,
});

/** Fase 7 (doc 10 §3) — Google Workspace/Microsoft 365 real. */
export const adminIntegrationsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/integrations",
  component: LazyAdminIntegrationsPage,
});

/** Fase 9 (doc 10 §3/§6) — limite real de desconto sem escalonamento, editável só pelo Administrador da Organização. */
export const adminCommercialRulesRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/commercial-rules",
  component: LazyAdminCommercialRulesPage,
});

/** Fase 22 (doc 12 §3/§6) — CRUD real de pipeline/etapas, só Administrador da Organização. */
export const adminPipelinesRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/pipelines",
  component: LazyAdminPipelinesPage,
});

export const adminCustomFieldsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/custom-fields",
  component: LazyAdminCustomFieldsPage,
});

export const adminVerticalsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/verticals",
  component: LazyAdminVerticalsPage,
});

export const adminAutomationsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/automations",
  component: LazyAdminAutomationsPage,
});

/** Fase 7 do doc 14 — fila de resolução manual das reuniões do Read.ai sem casamento automático. */
export const adminReadAiUnmatchedRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/integrations/read-ai/unmatched",
  component: LazyAdminReadAiUnmatchedPage,
});

// =============================================================================================
// Fase 10 (doc 10 §3) — as 8 rotas antes `StubPage` (doc 09 §2), agora com conteúdo real.
// =============================================================================================

export const adminAiSkillsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/skills",
  component: LazyAdminAiSkillsPage,
});

export const adminAiKnowledgeRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/knowledge",
  component: LazyAdminAiKnowledgePage,
});

export const adminAiAutonomyRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/autonomy",
  component: LazyAdminAiAutonomyPage,
});

/** doc 19 — Consumo de IA, no lugar do cadastro de credencial (a chave vive no CMSaaS). */
export const adminAiUsageRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/usage",
  component: LazyAdminAiUsagePage,
});

/**
 * A rota antiga nao vira 404. Ela existia desde a Fase 10 e esta em link salvo, em atalho de
 * quem usa o produto e em spec — some a tela, fica o caminho, redirecionando para onde o
 * assunto foi parar.
 */
export const adminAiCredentialsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/credentials",
  beforeLoad: () => {
    throw redirect({ to: "/app/admin/ai/usage" });
  },
});

export const adminAiRunsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/runs",
  component: LazyAdminAiRunsPage,
});

/** Fase 7 do doc 14 — "desfazer ação de IA" em um clique (ai_action_undo_log). */
export const adminAiActionsRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/actions",
  component: LazyAdminAiActionsPage,
});

export const adminPrivacyRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/privacy",
  component: LazyAdminPrivacyPage,
});

export const adminAuditRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/audit",
  component: LazyAdminAuditPage,
});

/** Fase 11 (doc 10 §3) — trilha de auditoria GERAL (empresas, oportunidades, propostas etc.), distinta de `adminAuditRoute` (Fase 10, auditoria de IA). */
export const adminAuditTrailRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/audit-trail",
  component: LazyAdminAuditTrailPage,
});

export const adminAiAgentCommunicationTestRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/ai/agents/communication/test",
  component: LazyAdminAiAgentCommunicationTestPage,
});

/** Fase 1 do doc 14 — LGPD: política de retenção, pedidos de titular e exportação do tenant. */
export const adminDataRetentionRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/data-retention",
  component: LazyAdminDataRetentionPage,
});

/** Fase 7 do doc 14 — deduplicação assistida de empresas/pessoas (candidatos, preview, merge reversível). */
export const adminDuplicatesRoute = createRoute({
  getParentRoute: () => adminGuardaRoute,
  path: "/admin/duplicates",
  component: LazyAdminDuplicatesPage,
});
