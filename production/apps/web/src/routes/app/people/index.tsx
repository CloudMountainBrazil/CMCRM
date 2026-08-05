import { createRoute } from "@tanstack/react-router";
import { PeoplePage } from "../../../pages/people/PeoplePage.js";
import { PersonDetailPage } from "../../../pages/people/PersonDetailPage.js";
import { appRoute } from "../shell.js";

export const peopleListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people",
  component: PeoplePage,
});

export const personDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people/$personId",
  component: PersonDetailPage,
});
