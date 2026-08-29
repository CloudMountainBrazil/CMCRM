import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { IntegrationGate } from "../../../shell/IntegrationGate.js";
import { appRoute } from "../shell.js";

const LazyMessagesPage = lazyRouteComponent(
  () => import("../../../pages/messages/MessagesPage.js"),
  "MessagesPage",
);

export const messagesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/messages",
  /**
   * Fase 3 do doc 14 (escopo 3, D10): guard de rota real. Esconder o item de menu não impede
   * acesso por URL, link salvo ou notificação antiga — sem este gate a tela abriria vazia e
   * pareceria produto quebrado, em vez de dizer que falta configurar o Pre-Sales (F5: a
   * integração WhatsApp Cloud API foi descontinuada, "Mensagens" passou a depender do mesmo
   * gate de Propostas — `requires="messages"` continua espelhando `unlocked.proposals`).
   */
  component: () => (
    <IntegrationGate requires="messages">
      <LazyMessagesPage />
    </IntegrationGate>
  ),
});
