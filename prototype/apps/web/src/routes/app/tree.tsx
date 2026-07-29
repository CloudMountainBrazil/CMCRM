import { createRoute } from "@tanstack/react-router";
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

const appLeafRoutes = APP_ROUTES.filter((routeDef) => routeDef.path !== "/app/today").map((routeDef) =>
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
  ...appLeafRoutes,
  adminGuardRoute.addChildren(adminLeafRoutes),
]);
