import { useEffect, useState } from "react";
import { listCalendarEvents, type CalendarEventDto } from "../../api/calendar-events.js";

const POLL_INTERVAL_MS = 15_000;

function startOfTodayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function endOfTodayIso(): string {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

/**
 * Mini-calendário de Meu Dia (doc 12 Fase 11.4 Parte A) — janela real de hoje sobre
 * `calendar_events` (Fase 11.1), mesmo padrão de polling real de `useTodayMeetings`.
 */
export function useTodayCalendarEvents() {
  const [events, setEvents] = useState<CalendarEventDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listCalendarEvents({ from: startOfTodayIso(), to: endOfTodayIso() }).then((data) => {
      if (!cancelled) setEvents(data);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return { events: events ?? [], loading: events === null };
}
