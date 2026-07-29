import type { ReactNode } from "react";
import type { Communication, Company, Person } from "mock-data";
import { ConversationList } from "./ConversationList";
import { QueueList } from "./QueueList";
import type { QueueId } from "./queues";

export interface CommunicationsRosterProps {
  queueDefsCounts: Record<QueueId, number>;
  activeQueueId: QueueId;
  onSelectQueue: (id: QueueId) => void;
  communications: Communication[];
  companies: Company[];
  people: Person[];
  selectedId: string | null;
  onSelectCommunication: (id: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  claimedByMe: Set<string>;
  children: ReactNode;
}

/*
 * Layout de 3 colunas (filas/conversas/thread — doc 05 §9.1 App
 * Shell/§8.4). Abaixo de `lg` não há espaço para as 3 colunas lado a lado
 * (critério de responsividade do doc 05 §11/§15, incl. 390×844): sem
 * conversa selecionada mostra filas+lista em coluna única; com uma
 * selecionada, a thread ocupa a tela inteira com um botão "Voltar"
 * (`ThreadView`'s `mobileOnBack`). Decisão nova desta fase — o wireframe é
 * desktop-first e não define esse comportamento (mesmo raciocínio da
 * sidebar auto-recolhível abaixo de 768px, decisão 17 do doc 08).
 */
export function CommunicationsRoster({
  queueDefsCounts,
  activeQueueId,
  onSelectQueue,
  communications,
  companies,
  people,
  selectedId,
  onSelectCommunication,
  searchQuery,
  onSearchChange,
  claimedByMe,
  children,
}: CommunicationsRosterProps) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className={`w-full flex-col lg:flex lg:w-auto lg:flex-row ${selectedId ? "hidden lg:flex" : "flex"}`}>
        <QueueList activeQueueId={activeQueueId} onSelect={onSelectQueue} countFor={(id) => queueDefsCounts[id] ?? 0} />
        <ConversationList
          communications={communications}
          companies={companies}
          people={people}
          selectedId={selectedId}
          onSelect={onSelectCommunication}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          claimedByMe={claimedByMe}
        />
      </div>
      <div className={`min-w-0 flex-1 ${selectedId ? "flex" : "hidden lg:flex"}`}>{children}</div>
    </div>
  );
}
