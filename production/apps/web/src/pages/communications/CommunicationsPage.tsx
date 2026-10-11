import { Inbox, Map } from "lucide-react";
import { Tabs } from "./ui.js";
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
 * doc 19 Fase de Interface, tarefa A4 (29/09/2026): a alternância passa a usar o `Tabs`, com
 * `fillHeight`. A exceção registrada aqui até hoje (Radix embrulhava o conteúdo sem repassar
 * altura, e `EmailQueueView` precisa de `flex-1 min-h-0` vindo do pai para o painel de leitura
 * rolar dentro de si) não desapareceu — ela virou uma prop do componente. Com `fillHeight`,
 * `Root`/`List`/`Content` do `Tabs` viram coluna flex com `min-h-0`, e a caixa de e-mail volta
 * a receber a altura do pai. **A altura continua sendo um requisito desta tela, não um
 * detalhe**: se `Tabs` mudar de novo e `fillHeight` deixar de repassar altura, a caixa de
 * e-mail volta a rolar a página inteira em vez do painel.
 *
 * Fase 3 do refactor de interface (11/10/2026): `Tabs` passou de `design-system` para a peça
 * local `./ui.tsx` (lote Trabalho/E-mail) — `fillHeight` portado à letra, ver comentário lá.
 */

type Visao = "caixa" | "mapa";

export function CommunicationsPage() {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <Tabs
        ariaLabel="Visões de Comunicações"
        fillHeight
        items={[
          {
            value: "caixa" satisfies Visao,
            label: "Caixa de entrada",
            icon: <Inbox />,
            // Renderização condicional (Radix desmonta a aba inativa por padrão) e não
            // `hidden`: a caixa de e-mail faz polling da fila, e mantê-la montada atrás do
            // mapa deixaria uma tela invisível consultando o servidor.
            content: <EmailQueueView />,
          },
          {
            value: "mapa" satisfies Visao,
            label: "Mapa de contato",
            icon: <Map />,
            content: <ContactMapView />,
          },
        ]}
      />
    </div>
  );
}
