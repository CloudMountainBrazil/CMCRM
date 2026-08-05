import { createRoute } from "@tanstack/react-router";
import { AppShellPage } from "../../pages/AppShellPage.js";
import { appRoute } from "./shell.js";

/** Rota-índice de `/app` (exata) — conteúdo original da Fase 0 (prova de sessão/tenant). */
export const appIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: AppShellPage,
});
