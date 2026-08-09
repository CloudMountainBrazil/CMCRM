import { CommunicationsQueueView } from "../communications/CommunicationsQueueView.js";

/**
 * Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md): tela "Mensagens" —
 * UI de chat/conversa reaproveitando `CommunicationsQueueView` (mesma bolha real já usada em
 * `CommunicationsPage`, não redesenhada), filtrada a `channel === "whatsapp"`. Backend
 * inalterado (mesmo `communications`/`communication_messages` da Fase 5/12) — a separação é
 * só de navegação/tela, nunca um pipeline paralelo (decisão 12, seção 1.3 do plano). Item de
 * nav gated por `whatsappConfigured` (`useSession.ts`) — só aparece quando a organização tem
 * WhatsApp Cloud API real configurado.
 */
export function MessagesPage() {
  return (
    <CommunicationsQueueView
      pageTitle="Mensagens"
      channelFilter="whatsapp"
      emptyTitle="Nenhuma mensagem ainda"
      emptyDescription="A fila fica vazia até a primeira mensagem real chegar pelo WhatsApp Cloud API."
    />
  );
}
