import { EmailQueueView } from "./EmailQueueView.js";

/**
 * Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md) — renomeado para
 * "E-Mail" e filtrado a `channel==="email"` (09/08/2026).
 *
 * Fase 12 ampliada (11/08/2026): a tela Outlook real chegou — `EmailQueueView.tsx` (lista+
 * leitor+compose com assunto/CC/BCC/rich text/busca), substituindo a bolha de chat que este
 * componente reaproveitava de `CommunicationsQueueView.tsx` (agora exclusiva de WhatsApp,
 * `MessagesPage.tsx`). Gap antigo desta seção (registrado desde 09/08) fechado.
 */
export function CommunicationsPage() {
  return <EmailQueueView />;
}
