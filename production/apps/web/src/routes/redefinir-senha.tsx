import { createRoute } from "@tanstack/react-router";
import { RedefinirSenhaPage } from "../pages/RedefinirSenhaPage.js";
import { rootRoute } from "./root.js";

/** `/redefinir-senha` — pública: é onde caem o link de recuperação e o de convite. */
export const redefinirSenhaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/redefinir-senha",
  component: RedefinirSenhaPage,
});
