import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EventManager, type CalendarEvent, type EventManagerHandle } from "./EventManager.js";
import { ApiError } from "../../api/client.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { useUsuarioDaSessao } from "../../shell/useSession.js";
import { listUsers } from "../../api/users-teams.js";
import { Button } from "./ui.js";
import { PlusIcon } from "./icons";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  updateCalendarEvent,
  type CalendarEventDto,
  type CalendarEventSource,
} from "../../api/calendar-events.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
 *
 * Fase 2 dos feedbacks do dono (12/10/2026): título duplicado (`<h2>Calendário</h2>` — o
 * `PageHeader` do shell já mostra o mesmo texto, derivado da navegação) removido; "Novo
 * evento" migrou da faixa de ferramentas do `EventManager` para `actions` do `PageChrome`
 * (ver `usePageChrome` abaixo) — a faixa ficava apertada demais para caber numa linha a
 * 1280px com ele dentro. A reorganização da faixa em si (tipografia e layout) é toda
 * dentro de `EventManager.tsx`.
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

function toCalendarEvent(dto: CalendarEventDto, viewerId: string | undefined): CalendarEvent {
  return {
    ownerUserId: dto.ownerUserId,
    attendeeUserIds: dto.attendeeUserIds ?? [],
    // CRM-V (dono): dono e participantes veem, só o dono escreve — o participante abre o
    // evento só para leitura (o servidor responderia 403 ao salvar/excluir).
    readOnly: viewerId !== undefined && dto.ownerUserId !== viewerId,
    id: dto.id,
    title: dto.title,
    description: dto.description ?? undefined,
    startTime: new Date(dto.startsAt),
    endTime: new Date(dto.endsAt),
    // Feedbacks do dono (13/10/2026): faltava repassar `allDay` do DTO real — as 4 visões
    // tratavam todo evento como se tivesse hora (ver `EventManager.tsx`).
    allDay: dto.allDay,
    color: SOURCE_COLOR[dto.source],
    category: SOURCE_LABEL[dto.source],
  };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function NovoEventoButton({ onClick }: { onClick: () => void }) {
  return (
    <Button onClick={onClick}>
      <PlusIcon />
      Novo evento
    </Button>
  );
}

export function CalendarPage() {
  const criar = useChaveDeCriacao();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { user, loading: sessionLoading } = useUsuarioDaSessao();
  const viewerId = user?.id;
  const [participantOptions, setParticipantOptions] = useState<{ id: string; name: string }[]>([]);
  const eventManagerRef = useRef<EventManagerHandle>(null);

  /**
   * Fase 2 (feedbacks do dono 12/10): "Novo evento" saiu da faixa de ferramentas do
   * `EventManager` (apertada demais para caber numa linha a 1280px com ele dentro) e virou
   * `actions` do `PageChrome`, ao lado do título — mesmo lugar de "Personalizar blocos" em
   * `TodayPage.tsx`. O clique só repassa para o handle imperativo que o próprio
   * `EventManager` expõe: o estado/handler de abrir o diálogo continua lá, sem duplicar.
   * `useMemo` abaixo evita recriar o elemento (e republicar no chrome) a cada render do
   * componente — a referência só muda quando `loading` muda de verdade.
   */
  // CRM-AUD2: "Novo evento" (e editar/arrastar/remover, dentro do `EventManager`) exige `business.write`.
  const podeEscrever = usePodeEscrever();
  const actions = useMemo(
    () =>
      loading || !podeEscrever ? undefined : (
        <NovoEventoButton onClick={() => eventManagerRef.current?.openCreateDialog()} />
      ),
    [loading, podeEscrever],
  );

  /**
   * Item 2 do plano de fidelidade (feedbacks do dono 12/10): "deve caber na tela sem
   * scroll". `fills: true` tira esta página do container que rola em `AppShellLayout.tsx`
   * (`PageViewport`) e devolve um `min-h-0 flex-1 flex-col` para o conteúdo — a partir daqui
   * quem decide o que rola por dentro é o próprio `EventManager`.
   */
  usePageChrome({ actions, fills: true });

  const reload = useCallback(async () => {
    const rows = await listCalendarEvents();
    setEvents(rows.map((row) => toCalendarEvent(row, viewerId)));
  }, [viewerId]);

  /** Usuários ativos da organização, para o campo "Participantes" (falha na lista não derruba a agenda). */
  useEffect(() => {
    let cancelled = false;
    listUsers({ assignable: true })
      .then((rows) => {
        if (cancelled) return;
        setParticipantOptions(
          rows.filter((row) => row.id !== viewerId).map((row) => ({ id: row.id, name: row.name })),
        );
      })
      .catch(() => {
        if (!cancelled) setParticipantOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [viewerId]);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — `reload` é
   * chamada e AGUARDADA (`await reload()`) em `handleCreate`/`handleUpdate`/`handleDelete`
   * (fora deste efeito) antes de forçar o remount do `EventManager` via `reloadKey`.
   * `useAsyncData.refetch()` não é aguardável, não serve como substituto aqui (mesmo motivo
   * de `refreshSidebar` em `AiAnalysisPage.tsx`).
   */
  useEffect(() => {
    // Espera a sessão: sem o id de quem vê, não dá para saber quais eventos abrem só para leitura.
    if (sessionLoading) return;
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
  }, [reload, sessionLoading]);

  /**
   * CMCRM-F4-004 (achado da F4): erro de validação (ex. fim antes do início) joga de volta
   * para `EventManager`, que mantém o diálogo aberto com o rascunho intacto e mostra a
   * mensagem ali — reload()/remount via `reloadKey` só fazem sentido quando a criação de
   * fato aconteceu; nada mudou no backend numa falha, então remontar só jogaria fora o que
   * a pessoa estava digitando sem ganhar nenhuma sincronização real em troca.
   */
  async function handleCreate(event: Omit<CalendarEvent, "id">): Promise<void> {
    setError(null);
    try {
      await criar((chave) =>
        createCalendarEvent(
          {
            title: event.title,
            description: event.description,
            startsAt: event.startTime.toISOString(),
            endsAt: event.endTime.toISOString(),
            attendeeUserIds: event.attendeeUserIds ?? [],
          },
          chave,
        ),
      );
    } catch (err) {
      throw new Error(errorMessage(err, "Não foi possível criar o evento."), { cause: err });
    }
    await reload();
    setReloadKey((key) => key + 1);
  }

  async function handleUpdate(id: string, patch: Partial<CalendarEvent>): Promise<void> {
    setError(null);
    try {
      await updateCalendarEvent(id, {
        title: patch.title,
        description: patch.description,
        startsAt: patch.startTime ? patch.startTime.toISOString() : undefined,
        endsAt: patch.endTime ? patch.endTime.toISOString() : undefined,
        attendeeUserIds: patch.attendeeUserIds,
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
    <div className="flex min-h-0 flex-1 flex-col px-4 py-3 lg:px-6 lg:py-4">
      {error ? <InlineError message={error} className="mb-4 flex-shrink-0 break-words" /> : null}
      {loading ? (
        <div className="flex max-w-[420px] flex-col gap-2.5">
          {["100%", "100%", "100%"].map((width, index) => (
            <div key={index} className="skeleton-line" style={{ width }} />
          ))}
        </div>
      ) : (
        <EventManager
          ref={eventManagerRef}
          key={reloadKey}
          events={events}
          participantOptions={participantOptions}
          onEventCreate={handleCreate}
          onEventUpdate={handleUpdate}
          onEventDelete={handleDelete}
          className="min-h-0 flex-1"
        />
      )}
    </div>
  );
}
