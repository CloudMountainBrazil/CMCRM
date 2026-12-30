import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyMessagesPage = lazyRouteComponent(
  () => import("../../../pages/messages/TeamPage.js"),
  "TeamPage",
);

export const messagesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/messages",
  validateSearch: (search: Record<string, unknown>): { aba?: "equipe" | "cmpcp" } => ({
    aba: search.aba === "equipe" || search.aba === "cmpcp" ? search.aba : undefined,
  }),
  // Sem gate: a conversa da equipe vale também sem pré-vendas. A parte do CMPCP só aparece pareada.
  component: LazyMessagesPage,
});
