import { EmptyState, Input } from "design-system";
import type { Communication, Company, Person } from "mock-data";
import { formatRelativeShort } from "./format";

export interface ConversationListProps {
  communications: Communication[];
  companies: Company[];
  people: Person[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  claimedByMe: Set<string>;
}

function conversationName(communication: Communication, companies: Company[], people: Person[]): string {
  const person = people.find((candidate) => candidate.id === communication.relatedPersonId);
  const company = companies.find((candidate) => candidate.id === communication.relatedCompanyId);
  if (person && company) return `${person.name} · ${company.name}`;
  if (person) return person.name;
  if (company) return company.name;
  if (communication.channel === "whatsapp" && !communication.relatedLeadId) return communication.fromLabel;
  if (communication.channel === "whatsapp") return "Número desconhecido";
  return communication.fromLabel;
}

export function ConversationList({
  communications,
  companies,
  people,
  selectedId,
  onSelect,
  searchQuery,
  onSearchChange,
  claimedByMe,
}: ConversationListProps) {
  const filtered = communications.filter((communication) => {
    if (!searchQuery.trim()) return true;
    const haystack = `${conversationName(communication, companies, people)} ${communication.subject ?? ""} ${communication.preview}`.toLowerCase();
    return haystack.includes(searchQuery.trim().toLowerCase());
  });

  return (
    <div className="flex w-full flex-shrink-0 flex-col border-r border-border bg-surface lg:w-[300px]" data-testid="conversation-list">
      <div className="flex-shrink-0 border-b border-border p-2">
        <Input
          type="search"
          aria-label="Buscar conversas"
          placeholder="Buscar conversas…"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          className="w-full"
        />
      </div>
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Nenhuma conversa nesta fila"
              description="Novas conversas aparecem aqui assim que chegarem ou quando um agente precisar da sua ajuda."
            />
          </div>
        ) : (
          filtered.map((communication) => {
            const active = communication.id === selectedId;
            const unread = communication.status === "novo";
            const showHandoffTag = Boolean(communication.handoff) && !claimedByMe.has(communication.id);
            return (
              <button
                key={communication.id}
                type="button"
                data-communication-id={communication.id}
                data-selected={active ? "true" : undefined}
                onClick={() => onSelect(communication.id)}
                className={`flex w-full items-start gap-2.5 border-b border-border px-3 py-2.5 text-left ${
                  active ? "bg-mist" : "hover:bg-neutral-50"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${
                    unread ? "bg-accent" : "border-[1.5px] border-neutral-300 bg-transparent"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-1.5">
                    <span className="truncate font-sans text-xs font-semibold text-text">
                      {conversationName(communication, companies, people)}
                    </span>
                    <span className="flex-shrink-0 font-sans text-[10.5px] text-text-muted">
                      {formatRelativeShort(communication.receivedAt)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-sans text-[11.5px] text-text-soft">
                    {communication.subject ?? communication.preview}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide ${
                        communication.channel === "email" ? "bg-mist text-accent" : "bg-success-bg text-success"
                      }`}
                    >
                      {communication.channel === "email" ? "E-mail" : "WhatsApp"}
                    </span>
                    {isUnassociated(communication) ? (
                      <span className="rounded-full bg-warning-bg px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-warning">
                        Não associado
                      </span>
                    ) : null}
                    {showHandoffTag ? (
                      <span className="rounded-full bg-danger-bg px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-danger">
                        Handoff
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function isUnassociated(communication: Communication): boolean {
  return !communication.relatedCompanyId;
}
