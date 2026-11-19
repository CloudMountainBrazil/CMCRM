import { createRoute } from "@tanstack/react-router";
import { LoginPage } from "../pages/LoginPage.js";
import { rootRoute } from "./root.js";

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  // `erro=cmiam` é como a página de retorno do login único devolve a pessoa com a falha.
  validateSearch: (busca: Record<string, unknown>): { erro?: "cmiam" } =>
    busca.erro === "cmiam" ? { erro: "cmiam" } : {},
  component: LoginPage,
});
