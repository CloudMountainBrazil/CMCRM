import { useState } from "react";
import { EmailQueueView } from "./EmailQueueView.js";
import { ContactMapView } from "./ContactMapView.js";

/**
 * Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md) — renomeado para
 * "E-Mail" e filtrado a `channel==="email"` (09/08/2026).
 *
 * Fase 12 ampliada (11/08/2026): a tela Outlook real chegou — `EmailQueueView.tsx` (lista+
 * leitor+compose com assunto/CC/BCC/rich text/busca), substituindo a bolha de chat que este
 * componente reaproveitava de `CommunicationsQueueView.tsx` (agora exclusiva de WhatsApp,
 * `MessagesPage.tsx`). Gap antigo desta seção (registrado desde 09/08) fechado.
 *
 * doc 21 Fase 3 (22/08/2026): a rota ganhou uma segunda visão, o mapa de contato. A caixa de
 * entrada continua sendo o que abre — nada foi tirado dela e o seu layout não mudou.
 *
 * ⚠ A alternância é feita aqui, à mão, e NÃO com o `Tabs` do design-system, de propósito: o
 * `TabsContent` do Radix renderiza o conteúdo dentro de um bloco com `pt-4` e sem `flex`, e o
 * `EmailQueueView` depende de `flex-1 min-h-0` vindo do pai para o painel de leitura ter
 * altura. Trocado por `Tabs`, a caixa de e-mail perde a altura e passa a rolar a página
 * inteira. São duas visões de uma tela, não abas de um cartão.
 */

type Visao = "caixa" | "mapa";

const VISOES: Array<{ id: Visao; label: string }> = [
  { id: "caixa", label: "Caixa de entrada" },
  { id: "mapa", label: "Mapa de contato" },
];

export function CommunicationsPage() {
  const [visao, setVisao] = useState<Visao>("caixa");

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label="Visões de Comunicações"
        className="flex flex-shrink-0 items-center gap-1 border-b border-border bg-surface px-4 py-1.5"
      >
        {VISOES.map((item) => {
          const ativa = visao === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={ativa}
              onClick={() => setVisao(item.id)}
              className={`rounded-[var(--radius)] px-2.5 py-1 font-sans text-[12px] font-medium transition-colors ${
                ativa
                  ? "bg-mist text-accent"
                  : "text-text-muted hover:bg-neutral-100 hover:text-text"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/*
       * Renderização condicional e não `hidden`: a caixa de e-mail faz polling da fila, e
       * mantê-la montada atrás do mapa deixaria uma tela invisível consultando o servidor.
       */}
      {visao === "caixa" ? <EmailQueueView /> : <ContactMapView />}
    </div>
  );
}
