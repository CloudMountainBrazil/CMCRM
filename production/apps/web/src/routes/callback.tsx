import { createRoute } from "@tanstack/react-router";
import { CallbackPage } from "../pages/CallbackPage.js";
import { rootRoute } from "./root.js";

/** Alvo do `redirect_uri` OIDC — troca o `code` pelo token real (Authorization Code + PKCE). */
export const callbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/callback",
  component: CallbackPage,
});
