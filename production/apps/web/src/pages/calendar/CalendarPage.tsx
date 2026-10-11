import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useState } from "react";
import { EventManager, type CalendarEvent } from "./EventManager.js";
import { ApiError } from "../../api/client.js";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  updateCalendarEvent,
  type CalendarEventDto,
  type CalendarEventSource,
} from "../../api/calendar-events.js";

/**
 * Calendário (Fase 11.2, doc 12) — religa o `EventManager` (Fase 11, dado mockado até aqui)
 * ao backend real de `calendar_events` (Fase 11.1). Month/Week/Day/List mostram eventos
 * reais da organização (manuais + já sincronizados de Google/Microsoft, quando uma conexão
 * real existir — nenhuma existe neste ambiente ainda, Fase 11.1 segue PARCIAL/bloqueada
 * aguardando credencial+conta reais).
 *
 * `EventManager` mantém estado próprio (semeado uma única vez de `events` no mount, sem
 * `useEffect` de sincronização) e devolve o evento inteiro com um id fake (`Math.random()`)
 * em `onEventCreate` — não dá para confiar nesse id nem no estado interno após uma mutação
 * real. Por isso o remount é forçado via `key={reloadKey}` a cada create/update/delete
 * (sucesso OU falha), sempre a partir de uma releitura real do backend — nunca mistura o
 * estado otimista do componente com o dado real, mesma disciplina de "nunca fingir
 * sincronizado" já usada no resto do módulo de integrações.
 *
 * Gap real registrado (doc 12 §6): `category`/`tags`/`attendees`/`color` do formulário do
 * `EventManager` não têm coluna equivalente em `calendar_events` (schema da Fase 11.1) — não
 * são persistidos, revertem ao valor derivado do backend no próximo reload. `color` é
 * recalculado a partir do `source` real (manual/google/microsoft) a cada carga, não da
 * escolha do usuário no formulário — evita fingir uma personalização que não sobrevive a um
 * refresh real.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): o skeleton de carregamento
 * saiu do `SkeletonStack` do pacote de componentes compartilhado e virou markup direto aqui —
 * mesma técnica já aplicada em `TrocaDeSenhaPage.tsx`, só que com as três larguras que esta
 * tela já passava (`100%`/`100%`/`100%`, não o default do pacote).
 */
const SOURCE_COLOR: Record<CalendarEventSource, string> = {
  manual: "ciano",
  google: "azul",
  microsoft: "roxo",
};
const SOURCE_LABEL: Record<CalendarEventSource, string> = {
  manual: "Manual",
  google: "Google Calendar",
  microsoft: "Microsoft Calendar",
};

function toCalendarEvent(dto: CalendarEventDto): CalendarEvent {
  return {
    id: dto.id,
    title: dto.title,
    description: dto.description ?? undefined,
    startTime: new Date(dto.startsAt),
    endTime: new Date(dto.endsAt),
    color: SOURCE_COLOR[dto.source],
    category: SOURCE_LABEL[dto.source],
  };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function CalendarPage() {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(async () => {
    const rows = await listCalendarEvents();
    setEvents(rows.map(toCalendarEvent));
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — `reload` é
   * chamada e AGUARDADA (`await reload()`) em `handleCreate`/`handleUpdate`/`handleDelete`
   * (fora deste efeito) antes de forçar o remount do `EventManager` via `reloadKey`.
   * `useAsyncData.refetch()` não é aguardável, não serve como substituto aqui (mesmo motivo
   * de `refreshSidebar` em `AiAnalysisPage.tsx`).
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `reload` é reaproveitada (aguardada) fora deste efeito também.
    setLoading(true);
    reload()
      .catch((err: unknown) => {
        if (!cancelled) setError(mensagemDeCarregamento(err, "os eventos de calendário"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  async function handleCreate(event: Omit<CalendarEvent, "id">): Promise<void> {
    setError(null);
    try {
      await createCalendarEvent({
        title: event.title,
        description: event.description,
        startsAt: event.startTime.toISOString(),
        endsAt: event.endTime.toISOString(),
      });
    } catch (err) {
      setError(errorMessage(err, "Não foi possível criar o evento."));
    } finally {
      await reload();
      setReloadKey((key) => key + 1);
    }
  }

  async function handleUpdate(id: string, patch: Partial<CalendarEvent>): Promise<void> {
    setError(null);
    try {
      await updateCalendarEvent(id, {
        title: patch.title,
        description: patch.description,
        startsAt: patch.startTime ? patch.startTime.toISOString() : undefined,
        endsAt: patch.endTime ? patch.endTime.toISOString() : undefined,
      });
    } catch (err) {
      setError(errorMessage(err, "Não foi possível atualizar o evento."));
    } finally {
      await reload();
      setReloadKey((key) => key + 1);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setError(null);
    try {
      await deleteCalendarEvent(id);
    } catch (err) {
      setError(errorMessage(err, "Não foi possível excluir o evento."));
    } finally {
      await reload();
      setReloadKey((key) => key + 1);
    }
  }

  return (
    <div className="px-4 py-6 lg:px-6 lg:py-8">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-text">Calendário</h2>
      </div>
      {error ? <InlineError message={error} className="mb-4 break-words" /> : null}
      {loading ? (
        <div className="flex max-w-[420px] flex-col gap-2.5">
          {["100%", "100%", "100%"].map((width, index) => (
            <div key={index} className="skeleton-line" style={{ width }} />
          ))}
        </div>
      ) : (
        <EventManager
          key={reloadKey}
          events={events}
          onEventCreate={handleCreate}
          onEventUpdate={handleUpdate}
          onEventDelete={handleDelete}
        />
      )}
    </div>
  );
}
