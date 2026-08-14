import { createRouter } from "@tanstack/react-router";
import {
  adminAiActionsRoute,
  adminAiAgentCommunicationTestRoute,
  adminAiAutonomyRoute,
  adminAiCredentialsRoute,
  adminAiKnowledgeRoute,
  adminAiRunsRoute,
  adminAiSkillsRoute,
  adminAuditRoute,
  adminAuditTrailRoute,
  adminCommercialRulesRoute,
  adminIntegrationsRoute,
  adminOrganizationRoute,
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
import { leadDetailRoute, leadsListRoute } from "./routes/app/leads/index.js";
import { meetingDetailRoute, meetingsListRoute } from "./routes/app/meetings/index.js";
import { messagesRoute } from "./routes/app/messages/index.js";
import { myAccountRoute } from "./routes/app/my-account/index.js";
import {
  opportunitiesListRoute,
  opportunityDetailRoute,
} from "./routes/app/opportunities/index.js";
import { peopleListRoute, personDetailRoute } from "./routes/app/people/index.js";
import { productsListRoute } from "./routes/app/products/index.js";
import { reportsListRoute } from "./routes/app/reports/index.js";
import { pipelineRoute } from "./routes/app/pipeline/index.js";
import { appRoute } from "./routes/app/shell.js";
import { tasksListRoute } from "./routes/app/tasks/index.js";
import { todayRoute } from "./routes/app/today/index.js";
import { callbackRoute } from "./routes/callback.js";
import { indexRoute } from "./routes/index.js";
import { loginRoute } from "./routes/login.js";
import { rootRoute } from "./routes/root.js";
import { setupRouteTree } from "./routes/setup.js";

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  callbackRoute,
  setupRouteTree,
  appRoute.addChildren([
    appIndexRoute,
    myAccountRoute,
    adminOrganizationRoute,
    adminUsersRoute,
    adminTeamsRoute,
    adminIntegrationsRoute,
    adminCommercialRulesRoute,
    adminPipelinesRoute,
    adminAiSkillsRoute,
    adminAiKnowledgeRoute,
    adminAiAutonomyRoute,
    adminAiCredentialsRoute,
    adminAiRunsRoute,
    adminAiActionsRoute,
    adminPrivacyRoute,
    adminReadAiUnmatchedRoute,
    adminDataRetentionRoute,
    adminDuplicatesRoute,
    adminAuditRoute,
    adminAuditTrailRoute,
    adminAiAgentCommunicationTestRoute,
    companiesListRoute,
    companyDetailRoute,
    economicGroupsListRoute,
    economicGroupDetailRoute,
    peopleListRoute,
    personDetailRoute,
    productsListRoute,
    opportunitiesListRoute,
    opportunityDetailRoute,
    leadsListRoute,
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

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
