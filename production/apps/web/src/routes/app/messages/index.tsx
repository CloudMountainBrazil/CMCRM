import { createRoute } from "@tanstack/react-router";
import { MessagesPage } from "../../../pages/messages/MessagesPage.js";
import { appRoute } from "../shell.js";

export const messagesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/messages",
  component: MessagesPage,
});
