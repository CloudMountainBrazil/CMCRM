import { createRoute, redirect } from "@tanstack/react-router";
import { isAuthenticated } from "../shell/auth";
import { rootRoute } from "./root";

/** `/` não tem tela própria — manda para a sessão simulada ou para o login. */
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: isAuthenticated() ? "/app/today" : "/login" });
  },
});
