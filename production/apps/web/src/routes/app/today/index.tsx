import { createRoute } from "@tanstack/react-router";
import { TodayPage } from "../../../pages/today/TodayPage.js";
import { appRoute } from "../shell.js";

export const todayRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/today",
  component: TodayPage,
});
