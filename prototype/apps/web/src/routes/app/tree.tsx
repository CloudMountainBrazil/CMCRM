import { createRoute } from "@tanstack/react-router";
import { CommunicationsPage } from "../../pages/communications/CommunicationsPage";
import { StubPage } from "../../pages/StubPage";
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

const appLeafRoutes = APP_ROUTES.filter(
  (routeDef) => routeDef.path !== "/app/today" && !COMMUNICATIONS_ROUTE_PATHS.has(routeDef.path),
).map((routeDef) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: routeDef.path.slice(APP_PREFIX.length),
    component: () => <StubPage title={routeDef.title} />,
  }),
);

const adminLeafRoutes = ADMIN_ROUTES.map((routeDef) =>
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
  ...appLeafRoutes,
  adminGuardRoute.addChildren(adminLeafRoutes),
]);
