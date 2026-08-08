import { createRoute } from "@tanstack/react-router";
import { MyAccountPage } from "../../../pages/my-account/MyAccountPage.js";
import { appRoute } from "../shell.js";

export const myAccountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/my-account",
  component: MyAccountPage,
});
