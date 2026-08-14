/**
 * Fase 7 do doc 14 — contrato do corpo do webhook do Read.ai. Não existe especificação real
 * disponível neste ambiente (sem credencial/conta Read.ai provisionada) — este é o contrato
 * que ESTE projeto define e documenta, seguindo o formato descrito no plano de produção
 * (resumo/transcrição/capítulos/itens de ação/participantes/tópicos). Se o formato real do
 * provedor divergir, é este parser que muda, nunca o resto do pipeline (matching/activity).
 */
export interface ReadaiChapter {
  title: string;
  startSeconds?: number;
  summary?: string;
}

export interface ReadaiActionItem {
  text: string;
  assignee?: string;
}

export interface ReadaiParticipant {
  name: string;
  email?: string;
  role?: string;
}

export interface ReadaiTopic {
  label: string;
  isObjection?: boolean;
}

export interface ReadaiWebhookPayload {
  externalMeetingId: string;
  title: string | null;
  summary: string | null;
  transcript: string | null;
  chapters: ReadaiChapter[];
  actionItems: ReadaiActionItem[];
  participants: ReadaiParticipant[];
  topics: ReadaiTopic[];
  calendarEventId: string | null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Best-effort real: campos com formato errado são descartados individualmente (nunca derrubam o webhook inteiro), só `meetingId` ausente é erro real (sem ele não há como fazer upsert idempotente). */
export function parseReadaiWebhookPayload(body: unknown): ReadaiWebhookPayload {
  const raw = (body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(raw.meetingId)) {
    throw new Error("campo obrigatório ausente ou inválido: meetingId");
  }

  const chapters: ReadaiChapter[] = Array.isArray(raw.chapters)
    ? raw.chapters
        .filter(
          (c): c is Record<string, unknown> =>
            typeof c === "object" &&
            c !== null &&
            isNonEmptyString((c as Record<string, unknown>).title),
        )
        .map((c) => ({
          title: c.title as string,
          startSeconds: typeof c.startSeconds === "number" ? c.startSeconds : undefined,
          summary: isNonEmptyString(c.summary) ? c.summary : undefined,
        }))
    : [];

  const actionItems: ReadaiActionItem[] = Array.isArray(raw.actionItems)
    ? raw.actionItems
        .filter(
          (i): i is Record<string, unknown> =>
            typeof i === "object" &&
            i !== null &&
            isNonEmptyString((i as Record<string, unknown>).text),
        )
        .map((i) => ({
          text: i.text as string,
          assignee: isNonEmptyString(i.assignee) ? i.assignee : undefined,
        }))
    : [];

  const participants: ReadaiParticipant[] = Array.isArray(raw.participants)
    ? raw.participants
        .filter(
          (p): p is Record<string, unknown> =>
            typeof p === "object" &&
            p !== null &&
            isNonEmptyString((p as Record<string, unknown>).name),
        )
        .map((p) => ({
          name: p.name as string,
          email: isNonEmptyString(p.email) ? (p.email as string).toLowerCase().trim() : undefined,
          role: isNonEmptyString(p.role) ? p.role : undefined,
        }))
    : [];

  const topics: ReadaiTopic[] = Array.isArray(raw.topics)
    ? raw.topics
        .filter(
          (t): t is Record<string, unknown> =>
            typeof t === "object" &&
            t !== null &&
            isNonEmptyString((t as Record<string, unknown>).label),
        )
        .map((t) => ({
          label: t.label as string,
          isObjection: typeof t.isObjection === "boolean" ? t.isObjection : undefined,
        }))
    : [];

  return {
    externalMeetingId: (raw.meetingId as string).trim(),
    title: isNonEmptyString(raw.title) ? raw.title : null,
    summary: isNonEmptyString(raw.summary) ? raw.summary : null,
    transcript: isNonEmptyString(raw.transcript) ? raw.transcript : null,
    chapters,
    actionItems,
    participants,
    topics,
    calendarEventId: isNonEmptyString(raw.calendarEventId) ? raw.calendarEventId : null,
  };
}
