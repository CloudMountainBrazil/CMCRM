import { createRoute } from "@tanstack/react-router";
import { LoginPage } from "../pages/LoginPage.js";
import { rootRoute } from "./root.js";

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});
