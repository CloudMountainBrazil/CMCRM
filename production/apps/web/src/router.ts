import * as Sentry from "@sentry/react";
import { createRouter } from "@tanstack/react-router";
import { RouteErrorFallback } from "./shell/RouteErrorFallback.js";
import { RouteNotFound } from "./shell/RouteNotFound.js";
import { RoutePendingFallback } from "./shell/RoutePendingFallback.js";
import {
  adminGuardaRoute,
  adminIndexRoute,
  adminAiActionsRoute,
  adminAiAgentCommunicationTestRoute,
  adminAiAutonomyRoute,
  adminAiCredentialsRoute,
  adminAiUsageRoute,
  adminAiKnowledgeRoute,
  adminAiRunsRoute,
  adminAiSkillsRoute,
  adminAuditRoute,
  adminAuditTrailRoute,
  adminAutomationsRoute,
  adminCommercialRulesRoute,
  adminCustomFieldsRoute,
  adminVerticalsRoute,
  adminIntegrationsRoute,
  adminOrganizationRoute,
  adminSubscriptionRoute,
  adminSystemHealthRoute,
  adminUpdatesRoute,
  adminPipelinesRoute,
  adminPrivacyRoute,
  adminReadAiUnmatchedRoute,
  adminDataRetentionRoute,
  adminDuplicatesRoute,
  adminTeamsRoute,
  adminUsersRoute,
} from "./routes/app/admin/index.js";
import { approvalsListRoute } from "./routes/app/approvals/index.js";
import { calendarRoute } from "./routes/app/calendar/index.js";
import { communicationsRoute } from "./routes/app/communications/index.js";
import { companiesListRoute, companyDetailRoute } from "./routes/app/companies/index.js";
import {
  economicGroupDetailRoute,
  economicGroupsListRoute,
} from "./routes/app/economic-groups/index.js";
import { appIndexRoute } from "./routes/app/index.js";
import { aiAnalysisRoute } from "./routes/app/intelligence/index.js";
import {
  bidDetailRoute,
  bidPairsRoute,
  supplierQueueRoute,
  bidsListRoute,
  leadDetailRoute,
  leadsListRoute,
} from "./routes/app/leads/index.js";
import { meetingDetailRoute, meetingsListRoute } from "./routes/app/meetings/index.js";
import { messagesRoute } from "./routes/app/messages/index.js";
import { myAccountRoute } from "./routes/app/my-account/index.js";
import {
  opportunitiesListRoute,
  unassignedOpportunitiesRoute,
  opportunityDetailRoute,
} from "./routes/app/opportunities/index.js";
import { patternsCatalogRoute } from "./routes/app/patterns/index.js";
import { peopleListRoute, personDetailRoute } from "./routes/app/people/index.js";
import { productsListRoute } from "./routes/app/products/index.js";
import { proposalsListRoute } from "./routes/app/proposals/index.js";
import { reportsListRoute } from "./routes/app/reports/index.js";
import { pipelineRoute } from "./routes/app/pipeline/index.js";
import { appRoute } from "./routes/app/shell.js";
import { tasksListRoute } from "./routes/app/tasks/index.js";
import { todayRoute } from "./routes/app/today/index.js";
import { indexRoute } from "./routes/index.js";
import { loginRoute } from "./routes/login.js";
import { retornoCmiamRoute } from "./routes/retorno-cmiam.js";
import { senhaRoute } from "./routes/senha.js";
import { redefinirSenhaRoute } from "./routes/redefinir-senha.js";
import { rootRoute } from "./routes/root.js";
import { setupRouteTree } from "./routes/setup.js";

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  retornoCmiamRoute,
  // F4 do doc 17: `/callback` saiu junto com o OIDC — não há mais redirecionamento de volta de
  // servidor nenhum. `/senha` entrou no lugar, e fica FORA de `/app` porque quem chega nela por
  // troca obrigatória ainda não pode entrar no app.
  senhaRoute,
  redefinirSenhaRoute,
  setupRouteTree,
  appRoute.addChildren([
    appIndexRoute,
    myAccountRoute,
    // Referência de engenharia com dados de exemplo: não vai para a imagem de produção.
    ...(import.meta.env.DEV ? [patternsCatalogRoute] : []),
    adminIndexRoute,
    adminGuardaRoute.addChildren([
      adminOrganizationRoute,
      adminSubscriptionRoute,
      adminSystemHealthRoute,
      adminUpdatesRoute,
      adminUsersRoute,
      adminTeamsRoute,
      adminIntegrationsRoute,
      adminCommercialRulesRoute,
      adminPipelinesRoute,
      adminCustomFieldsRoute,
      adminVerticalsRoute,
      adminAutomationsRoute,
      adminAiSkillsRoute,
      adminAiKnowledgeRoute,
      adminAiAutonomyRoute,
      adminAiCredentialsRoute,
      adminAiUsageRoute,
      adminAiRunsRoute,
      adminAiActionsRoute,
      adminPrivacyRoute,
      adminReadAiUnmatchedRoute,
      adminDataRetentionRoute,
      adminDuplicatesRoute,
      adminAuditRoute,
      adminAuditTrailRoute,
      adminAiAgentCommunicationTestRoute,
    ]),
    companiesListRoute,
    companyDetailRoute,
    economicGroupsListRoute,
    economicGroupDetailRoute,
    peopleListRoute,
    personDetailRoute,
    productsListRoute,
    opportunitiesListRoute,
    unassignedOpportunitiesRoute,
    opportunityDetailRoute,
    proposalsListRoute,
    leadsListRoute,
    bidsListRoute,
    bidPairsRoute,
    supplierQueueRoute,
    bidDetailRoute,
    leadDetailRoute,
    todayRoute,
    tasksListRoute,
    calendarRoute,
    communicationsRoute,
    messagesRoute,
    meetingsListRoute,
    meetingDetailRoute,
    approvalsListRoute,
    reportsListRoute,
    pipelineRoute,
    aiAnalysisRoute,
  ]),
]);

/**
 * Doc 18 §2 Fase 2, item 1: `defaultErrorComponent` envolve TODA rota casada numa
 * `CatchBoundary` propria (nao so as explicitas) - uma excecao de render em qualquer
 * uma das paginas some so com o conteudo daquela rota, nao com o app inteiro (tela
 * branca). `defaultOnCatch` reporta ao GlitchTip/Sentry ja inicializado em main.tsx
 * (mesmo destino do resto do error tracking do frontend) antes do fallback aparecer.
 */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteErrorFallback,
  defaultNotFoundComponent: RouteNotFound,
  defaultOnCatch: (error) => {
    Sentry.captureException(error);
  },
  // Doc 18 §2 Fase 2, item 6: cada rota de /app agora importa sua página via `import()`
  // dinâmico (`lazyRouteComponent`), e o TanStack Router só envolve o Match numa
  // `Suspense` quando existe `pendingComponent` (por rota) ou `defaultPendingComponent`
  // (aqui) — sem isto, a promise que o chunk lançado por `lazyRouteComponent` throwa
  // não teria boundary nenhum para capturar.
  defaultPendingComponent: RoutePendingFallback,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
