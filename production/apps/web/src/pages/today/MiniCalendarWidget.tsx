import type { ReactNode } from "react";
import type { CalendarEventDto, CalendarEventSource } from "../../api/calendar-events.js";
import type { MeetingDto } from "../../api/meetings.js";
import { formatMeetingTime } from "./format.js";
import { Panel, PanelEmpty, PanelRow } from "./Panels.js";

const CALENDAR_SOURCE_LABEL: Record<CalendarEventSource, string> = {
  manual: "Evento",
  google: "Google Calendar",
  microsoft: "Microsoft Calendar",
};

interface AgendaItem {
  key: string;
  time: string;
  hourLabel: string;
  title: string;
  meta: string;
  onAction: () => void;
}

export interface MiniCalendarWidgetProps {
  meetings: MeetingDto[];
  events: CalendarEventDto[];
  loading: boolean;
  onOpenMeeting: (meetingId: string) => void;
  onOpenCalendar: () => void;
}

/**
 * Mini-calendário compacto de Meu Dia (doc 12 §3 Fase 11.4 Parte A) — mini-lista (não a
 * grade de mês do `EventManager` inteiro, decisão da Fase 7.5: ilegível em miniatura),
 * mesclando `meetings` (já reais desde a Fase 6 do Gate F) e `calendar_events` (Fase
 * 11.1) numa única linha do tempo de hoje, ordenada por horário.
 */
export function MiniCalendarWidget({
  meetings,
  events,
  loading,
  onOpenMeeting,
  onOpenCalendar,
}: MiniCalendarWidgetProps) {
  const items: AgendaItem[] = [
    ...meetings.map((meeting) => ({
      key: `meeting:${meeting.id}`,
      time: meeting.scheduledAt,
      hourLabel: formatMeetingTime(meeting.scheduledAt).slice(0, 2),
      title: meeting.title,
      meta: `${formatMeetingTime(meeting.scheduledAt)} · Reunião · ${meeting.companyName ?? meeting.opportunityName ?? "Interna"}`,
      onAction: () => onOpenMeeting(meeting.id),
    })),
    ...events.map((event) => ({
      key: `event:${event.id}`,
      time: event.startsAt,
      hourLabel: event.allDay ? "dia" : formatMeetingTime(event.startsAt).slice(0, 2),
      title: event.title,
      meta: event.allDay
        ? `Dia todo · ${CALENDAR_SOURCE_LABEL[event.source]}`
        : `${formatMeetingTime(event.startsAt)} · ${CALENDAR_SOURCE_LABEL[event.source]}`,
      onAction: onOpenCalendar,
    })),
  ].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

  let panelBody: ReactNode;
  if (loading) {
    panelBody = <PanelEmpty>Carregando compromissos de hoje…</PanelEmpty>;
  } else if (items.length === 0) {
    panelBody = <PanelEmpty>Nenhum compromisso para hoje.</PanelEmpty>;
  } else {
    panelBody = items.map((item) => (
      <PanelRow
        key={item.key}
        avatarLabel={item.hourLabel}
        name={item.title}
        meta={item.meta}
        actionLabel="Ver"
        onAction={item.onAction}
      />
    ));
  }

  return (
    <div className="w-full lg:w-[320px] lg:flex-shrink-0">
      <Panel title="Hoje" count={items.length}>
        {panelBody}
      </Panel>
    </div>
  );
}
