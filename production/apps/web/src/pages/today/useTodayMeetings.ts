import { useEffect, useState } from "react";
import { listTodayMeetings, type MeetingDto } from "../../api/meetings.js";

const POLL_INTERVAL_MS = 15_000;

/** Painel "Agenda de hoje" real (Fase 6, doc 10 §3) — mesmo padrão de polling real de `useMyDayTasks` (Fase 4). */
export function useTodayMeetings() {
  const [meetings, setMeetings] = useState<MeetingDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listTodayMeetings().then((data) => {
      if (!cancelled) setMeetings(data);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return { meetings: meetings ?? [], loading: meetings === null };
}
