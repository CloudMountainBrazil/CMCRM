import { createRoute } from "@tanstack/react-router";
import { CommunicationsPage } from "../../../pages/communications/CommunicationsPage.js";
import { appRoute } from "../shell.js";

export const communicationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/communications",
  component: CommunicationsPage,
});
