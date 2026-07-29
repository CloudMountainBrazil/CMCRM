import { QUEUE_DEFS, type QueueId } from "./queues";

export interface QueueListProps {
  activeQueueId: QueueId;
  onSelect: (id: QueueId) => void;
  countFor: (id: QueueId) => number;
}

/*
 * Rail de filas (`design/comunicacoes-v1.html` `.col-queues`). Uma única
 * marcação responsiva: coluna vertical fixa em telas largas (`lg:`),
 * chips horizontais que quebram linha em telas estreitas — evita duplicar
 * a lista de filas em dois componentes só por causa do layout (doc 08,
 * decisão nova desta fase sobre responsividade das 3 colunas).
 */
export function QueueList({ activeQueueId, onSelect, countFor }: QueueListProps) {
  return (
    <nav
      aria-label="Filas de comunicações"
      className="flex flex-shrink-0 flex-wrap gap-1.5 border-b border-border bg-surface p-2 lg:w-[176px] lg:flex-none lg:flex-col lg:flex-nowrap lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-2"
    >
      {QUEUE_DEFS.map((queue) => {
        const count = countFor(queue.id);
        const active = queue.id === activeQueueId;
        return (
          <button
            key={queue.id}
            type="button"
            aria-current={active ? "true" : undefined}
            onClick={() => onSelect(queue.id)}
            className={`flex h-[30px] items-center gap-2 whitespace-nowrap rounded-ds px-2.5 font-sans text-xs font-medium ${
              active ? "bg-mist text-accent font-semibold" : "text-text-soft hover:bg-neutral-100"
            }`}
          >
            <span className="lg:flex-1 lg:text-left">{queue.label}</span>
            {queue.showCount ? (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                  active ? "bg-surface text-accent" : "bg-neutral-100 text-text-muted"
                }`}
              >
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
