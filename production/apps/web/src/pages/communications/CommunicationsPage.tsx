import { CommunicationsQueueView } from "./CommunicationsQueueView.js";

/**
 * Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md), correção pós-fechamento
 * 09/08/2026 (pedido explícito do proprietário do produto): "Comunicações" renomeado para
 * "E-Mail" e filtrado a `channel==="email"` (`WhatsApp` já tem tela própria, `MessagesPage.tsx`,
 * desde a mesma fase). ATENÇÃO — decisão consciente de escopo, não a tela Outlook completa da
 * Fase 12 ampliada (ainda bloqueada: sem assunto persistido/threading real/CC-BCC/anexo no
 * envio/busca): a visualização continua reaproveitando a MESMA bolha de chat de
 * `CommunicationsQueueView` (nenhum redesenho de leitor/composer aqui) — gap real registrado
 * na seção 6 do plano, não resolve sozinho a expectativa de "parecer um cliente de e-mail".
 */
export function CommunicationsPage() {
  return (
    <CommunicationsQueueView
      pageTitle="E-Mail"
      channelFilter="email"
      emptyTitle="Nenhum e-mail ainda"
      emptyDescription="A fila fica vazia até a primeira mensagem real chegar por e-mail (IMAP/SMTP ou OAuth Google/Microsoft já religados — Fase 12)."
    />
  );
}
