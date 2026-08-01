import { createRoute } from "@tanstack/react-router";
import { AdminAgentEditorPage } from "../../pages/admin/AdminAgentEditorPage";
import { AdminAIAgentsPage } from "../../pages/admin/AdminAIAgentsPage";
import { AdminAIOverviewPage } from "../../pages/admin/AdminAIOverviewPage";
import { AdminIntegrationDetailPage } from "../../pages/admin/AdminIntegrationDetailPage";
import { AdminIntegrationsPage } from "../../pages/admin/AdminIntegrationsPage";
import { AdminOrganizationPage } from "../../pages/admin/AdminOrganizationPage";
import { AdminPipelinesPage } from "../../pages/admin/AdminPipelinesPage";
import { AdminUsersPage } from "../../pages/admin/AdminUsersPage";
import { ApprovalsPage } from "../../pages/approvals/ApprovalsPage";
import { CommunicationsPage } from "../../pages/communications/CommunicationsPage";
import { CompaniesPage } from "../../pages/companies/CompaniesPage";
import { CompanyDetailPage } from "../../pages/companies/CompanyDetailPage";
import { GroupDetailPage } from "../../pages/groups/GroupDetailPage";
import { GroupsPage } from "../../pages/groups/GroupsPage";
import { LeadDetailPage } from "../../pages/leads/LeadDetailPage";
import { LeadsPage } from "../../pages/leads/LeadsPage";
import { MeetingBeforePage } from "../../pages/meetings/MeetingBeforePage";
import { MeetingProcessPage } from "../../pages/meetings/MeetingProcessPage";
import { MeetingsPage } from "../../pages/meetings/MeetingsPage";
import { OpportunitiesPage } from "../../pages/opportunities/OpportunitiesPage";
import { OpportunityDetailPage } from "../../pages/opportunities/OpportunityDetailPage";
import { PeoplePage } from "../../pages/people/PeoplePage";
import { PersonDetailPage } from "../../pages/people/PersonDetailPage";
import { ProductsPage } from "../../pages/products/ProductsPage";
import { ProposalsPage } from "../../pages/proposals/ProposalsPage";
import { ReportsPage } from "../../pages/reports/ReportsPage";
import { StubPage } from "../../pages/StubPage";
import { TasksPage } from "../../pages/tasks/TasksPage";
import { TodayPage } from "../../pages/today/TodayPage";
import { ADMIN_ROUTES, APP_ROUTES } from "../config";
import { adminGuardRoute, appIndexRoute, appRoute } from "./shell";

const APP_PREFIX = "/app";

/*
 * `/app/today` (Meu Dia) ganhou conteúdo real na Fase 6 — é a única exceção
 * ao `.map()` genérico sobre `StubPage` (decisão 18 do doc 08 continua
 * valendo para as demais ~47 rotas, ainda placeholder até as fases
 * seguintes). Mais simples do que criar uma segunda tabela de rotas: filtrar
 * a rota fora do `.map()` e declará-la à parte, com o mesmo `title`.
 */
const todayRouteDef = APP_ROUTES.find((routeDef) => routeDef.path === "/app/today");
if (!todayRouteDef) {
  throw new Error('Rota "/app/today" ausente de APP_ROUTES (routes/config.ts)');
}

const todayRoute = createRoute({
  getParentRoute: () => appRoute,
  path: todayRouteDef.path.slice(APP_PREFIX.length),
  component: TodayPage,
});

/*
 * Comunicações (Fase 7, doc 08 decisão 30): mesmo padrão da Fase 6 — as 3
 * rotas de Comunicações saem do `.map()` genérico. As duas rotas nomeadas
 * (`/email-atlas`, `/whatsapp-new-lead`) continuam existindo como
 * deep-links fixos (usadas por `communicationRoute()` em `pages/today` e
 * pela suíte Playwright da Fase 6), mas agora renderizam o layout real de 3
 * colunas com uma conversa pré-selecionada, em vez de página própria —
 * "vira estado de UI dentro do layout", não uma tela separada. Qualquer
 * seleção de conversa feita depois (inclusive nessas duas rotas) passa a
 * ser refletida via `?thread=<id>` (mesmo mecanismo de `?scenario=`), sem
 * navegação de rota — por isso o path original permanece intacto
 * imediatamente após entrar por uma dessas duas rotas nomeadas.
 */
const COMMUNICATIONS_ROUTE_PATHS = new Set(["/app/communications", "/app/communications/email-atlas", "/app/communications/whatsapp-new-lead"]);

const communicationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/communications",
  component: () => <CommunicationsPage />,
});

const communicationsEmailAtlasRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/communications/email-atlas",
  component: () => <CommunicationsPage preselectedCommunicationId="comm-carlos-revisao" />,
});

const communicationsWhatsappNewLeadRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/communications/whatsapp-new-lead",
  component: () => <CommunicationsPage preselectedCommunicationId="comm-whatsapp-desconhecido" />,
});

/*
 * Empresas (Fase 8, doc 08 decisão 36): `/app/companies` (lista) e
 * `/app/companies/atlas` saem do `.map()` genérico. Diferente de Meu Dia
 * (item 20) e Comunicações (item 30), a Empresa 360 não ganha uma rota
 * dedicada por empresa — uma única rota dinâmica (`/companies/$companySlug`)
 * cobre as 12 empresas do dataset; "atlas" continua sendo o slug da Atlas
 * Engenharia, a única exigida pelo doc 05 §5.
 */
const COMPANY_ROUTE_PATHS = new Set(["/app/companies", "/app/companies/atlas"]);

const companiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies",
  component: () => <CompaniesPage />,
});

const companyDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies/$companySlug",
  component: () => <CompanyDetailPage />,
});

/*
 * Oportunidades (Fase 9, mesmo padrão de Empresas — item 36 do doc 08):
 * `/app/opportunities` (lista) e `/app/opportunities/atlas-datacenter` saem
 * do `.map()` genérico. Uma única rota dinâmica (`/opportunities/
 * $opportunitySlug`) cobre as 12 oportunidades do dataset, não uma
 * rota-stub por oportunidade.
 */
const OPPORTUNITY_ROUTE_PATHS = new Set(["/app/opportunities", "/app/opportunities/atlas-datacenter"]);

const opportunitiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities",
  component: () => <OpportunitiesPage />,
});

const opportunityDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/$opportunitySlug",
  component: () => <OpportunityDetailPage />,
});

/*
 * Reuniões + Aprovações (Fase 10, doc 08 decisão 50): diferente de Empresas/
 * Oportunidades (item 36/41 — rota dinâmica `$slug` cobrindo todos os
 * registros), Reuniões segue o padrão nomeado de Comunicações (Fase 7):
 * `/app/meetings/atlas` e `/app/meetings/atlas/process` são as únicas rotas
 * de detalhe exigidas pelo doc 05 §5, pinadas à reunião real da Atlas
 * Engenharia — o wireframe (`design/reunioes-aprovacoes-v1.html`) desenha
 * "Antes"/"Depois da reunião" especificamente em torno dela, não como uma
 * 360 genérica por reunião. As outras 2 reuniões do dataset aparecem só na
 * lista (`/app/meetings`), com os estados reais nas colunas. `/app/approvals`
 * sai do `.map()` genérico junto.
 */
const MEETING_ROUTE_PATHS = new Set(["/app/meetings", "/app/meetings/atlas", "/app/meetings/atlas/process", "/app/approvals"]);

const meetingsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings",
  component: () => <MeetingsPage />,
});

const meetingBeforeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings/atlas",
  component: () => <MeetingBeforePage />,
});

const meetingProcessRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings/atlas/process",
  component: () => <MeetingProcessPage />,
});

const approvalsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/approvals",
  component: () => <ApprovalsPage />,
});

/*
 * Rotas remanescentes sem wireframe dedicado (Fase 13, doc 08 item 68):
 * Tarefas, Grupos econômicos, Pessoas, Leads, Produtos, Propostas e
 * Relatórios saem do `.map()` genérico — mesmo padrão de Empresas/
 * Oportunidades/Reuniões. Grupos/Pessoas/Leads seguem o padrão nomeado de
 * Reuniões (item 50): só o registro real exigido pelo doc 05 §5 tem rota
 * de detalhe própria; Produtos/Propostas/Relatórios não têm sub-rota de
 * detalhe no doc 05 §5, então ficam só como rota única.
 */
const TASK_ROUTE_PATHS = new Set(["/app/tasks"]);
const GROUP_ROUTE_PATHS = new Set(["/app/groups", "/app/groups/atlas-holding"]);
const PEOPLE_ROUTE_PATHS = new Set(["/app/people", "/app/people/carlos-mendes"]);
const LEADS_ROUTE_PATHS = new Set(["/app/leads", "/app/leads/lead-whatsapp"]);
const PRODUCTS_ROUTE_PATHS = new Set(["/app/products"]);
const PROPOSALS_ROUTE_PATHS = new Set(["/app/proposals"]);
const REPORTS_ROUTE_PATHS = new Set(["/app/reports"]);

const tasksRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  component: () => <TasksPage />,
});

const groupsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups",
  component: () => <GroupsPage />,
});

const groupDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups/atlas-holding",
  component: () => <GroupDetailPage />,
});

const peopleListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people",
  component: () => <PeoplePage />,
});

const personDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people/carlos-mendes",
  component: () => <PersonDetailPage />,
});

const leadsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads",
  component: () => <LeadsPage />,
});

const leadDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/lead-whatsapp",
  component: () => <LeadDetailPage />,
});

const productsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/products",
  component: () => <ProductsPage />,
});

const proposalsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/proposals",
  component: () => <ProposalsPage />,
});

const reportsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/reports",
  component: () => <ReportsPage />,
});

const appLeafRoutes = APP_ROUTES.filter(
  (routeDef) =>
    routeDef.path !== "/app/today" &&
    !COMMUNICATIONS_ROUTE_PATHS.has(routeDef.path) &&
    !COMPANY_ROUTE_PATHS.has(routeDef.path) &&
    !OPPORTUNITY_ROUTE_PATHS.has(routeDef.path) &&
    !MEETING_ROUTE_PATHS.has(routeDef.path) &&
    !TASK_ROUTE_PATHS.has(routeDef.path) &&
    !GROUP_ROUTE_PATHS.has(routeDef.path) &&
    !PEOPLE_ROUTE_PATHS.has(routeDef.path) &&
    !LEADS_ROUTE_PATHS.has(routeDef.path) &&
    !PRODUCTS_ROUTE_PATHS.has(routeDef.path) &&
    !PROPOSALS_ROUTE_PATHS.has(routeDef.path) &&
    !REPORTS_ROUTE_PATHS.has(routeDef.path),
).map((routeDef) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: routeDef.path.slice(APP_PREFIX.length),
    component: () => <StubPage title={routeDef.title} />,
  }),
);

/*
 * Administração parte 1 (Fase 11, doc 08 decisão 54): as 8 rotas do doc 05
 * §5 sobre Organização/Usuários/Equipes/Pipelines/Integrações saem do
 * `.map()` genérico — mesmo padrão de Empresas/Oportunidades/Reuniões.
 * Administração parte 2 (Fase 12): +3 rotas de IA (Visão geral, Agentes,
 * editor nomeado do agente Comunicação). `/app/admin/ai/agents/
 * communication/test` segue em `StubPage`: o wireframe faz do "Teste" uma
 * aba do editor (`AdminAgentEditorPage`), não uma rota própria — a rota
 * continua no catálogo geral de `ADMIN_ROUTES` sem nenhum link real
 * apontando para ela, mesmo padrão de `/app/proposals` na Fase 9 (item
 * 46: "abrir proposta" virou diálogo local, a rota genérica ficou órfã).
 * As 8 rotas restantes (Execuções/Privacidade/Auditoria/Diagnóstico)
 * continuam em `StubPage`, reservadas para fase futura.
 */
const ADMIN_ROUTE_PATHS = new Set([
  "/app/admin/organization",
  "/app/admin/users",
  "/app/admin/teams",
  "/app/admin/pipelines",
  "/app/admin/integrations",
  "/app/admin/integrations/google",
  "/app/admin/integrations/microsoft",
  "/app/admin/integrations/whatsapp",
  "/app/admin/ai",
  "/app/admin/ai/agents",
  "/app/admin/ai/agents/communication",
]);

const adminOrganizationRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/organization",
  component: () => <AdminOrganizationPage />,
});

const adminUsersRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/users",
  component: () => <AdminUsersPage initialTab="lista" />,
});

const adminTeamsRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/teams",
  component: () => <AdminUsersPage initialTab="equipes" />,
});

const adminPipelinesRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/pipelines",
  component: () => <AdminPipelinesPage />,
});

const adminIntegrationsRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/integrations",
  component: () => <AdminIntegrationsPage />,
});

const adminIntegrationGoogleRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/integrations/google",
  component: () => <AdminIntegrationDetailPage provider="google" />,
});

const adminIntegrationMicrosoftRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/integrations/microsoft",
  component: () => <AdminIntegrationDetailPage provider="microsoft" />,
});

const adminIntegrationWhatsappRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/integrations/whatsapp",
  component: () => <AdminIntegrationDetailPage provider="whatsapp" />,
});

const adminAIOverviewRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/ai",
  component: () => <AdminAIOverviewPage />,
});

const adminAIAgentsRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/ai/agents",
  component: () => <AdminAIAgentsPage />,
});

const adminAgentCommunicationRoute = createRoute({
  getParentRoute: () => adminGuardRoute,
  path: "/admin/ai/agents/communication",
  component: () => <AdminAgentEditorPage />,
});

const adminLeafRoutes = ADMIN_ROUTES.filter((routeDef) => !ADMIN_ROUTE_PATHS.has(routeDef.path)).map((routeDef) =>
  createRoute({
    getParentRoute: () => adminGuardRoute,
    path: routeDef.path.slice(APP_PREFIX.length),
    component: () => <StubPage title={routeDef.title} />,
  }),
);

export const appRouteTree = appRoute.addChildren([
  appIndexRoute,
  todayRoute,
  communicationsRoute,
  communicationsEmailAtlasRoute,
  communicationsWhatsappNewLeadRoute,
  companiesListRoute,
  companyDetailRoute,
  opportunitiesListRoute,
  opportunityDetailRoute,
  meetingsListRoute,
  meetingBeforeRoute,
  meetingProcessRoute,
  approvalsRoute,
  tasksRoute,
  groupsListRoute,
  groupDetailRoute,
  peopleListRoute,
  personDetailRoute,
  leadsListRoute,
  leadDetailRoute,
  productsRoute,
  proposalsRoute,
  reportsRoute,
  ...appLeafRoutes,
  adminGuardRoute.addChildren([
    adminOrganizationRoute,
    adminUsersRoute,
    adminTeamsRoute,
    adminPipelinesRoute,
    adminIntegrationsRoute,
    adminIntegrationGoogleRoute,
    adminIntegrationMicrosoftRoute,
    adminIntegrationWhatsappRoute,
    adminAIOverviewRoute,
    adminAIAgentsRoute,
    adminAgentCommunicationRoute,
    ...adminLeafRoutes,
  ]),
]);
