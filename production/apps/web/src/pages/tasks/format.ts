import type { BadgeVariant } from "./ui.js";
import type { TaskDto, TaskPriority, TaskStatus } from "../../api/tasks.js";
import { formatEventDateShort } from "../../shared/datetime.js";

export const PRIORITY_VARIANT: Record<TaskPriority, BadgeVariant> = {
  alta: "danger",
  media: "warning",
  baixa: "inactive",
};
export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
};

export const STATUS_VARIANT: Record<TaskStatus, BadgeVariant> = {
  aberta: "warning",
  "em-andamento": "warning",
  aguardando: "inactive",
  concluida: "success",
  cancelada: "inactive",
};
export const STATUS_LABEL: Record<TaskStatus, string> = {
  aberta: "Aberta",
  "em-andamento": "Em andamento",
  aguardando: "Aguardando",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

const OPEN_STATUSES: TaskStatus[] = ["aberta", "em-andamento", "aguardando"];

/**
 * Comparação contra `new Date()` real — o protótipo usava uma data de referência FIXA
 * (`2026-07-28`) só para screenshot determinístico do fixture (doc 10 §6, achado registrado
 * nesta fase); dado real precisa da hora real.
 */
export function isTaskOverdue(task: Pick<TaskDto, "dueAt" | "status">): boolean {
  if (!task.dueAt) return false;
  return OPEN_STATUSES.includes(task.status) && new Date(task.dueAt) < new Date();
}

/**
 * Fase 2 (doc 18 §2 item 4, achado real): `due_at` é `timestamptz` (migration 0006) e esta
 * função não especificava fuso — caía no fuso do navegador. Corrigido delegando a
 * `formatEventDateShort` (`shared/datetime.ts`), ancorada em América/São Paulo.
 */
export function formatDueAt(dueAt: string | null): string {
  if (!dueAt) return "Sem prazo";
  return formatEventDateShort(dueAt);
}

const BUSINESS_TIME_ZONE = "America/Sao_Paulo";

/**
 * Deslocamento (em minutos) de um fuso IANA em relação a UTC, no instante dado — calculado
 * via `Intl` em vez de hardcoded, pois o Brasil já mudou a regra de horário de verão mais de
 * uma vez.
 */
function timeZoneOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
    .formatToParts(instant)
    .reduce<Record<string, string>>((acc, part) => {
      acc[part.type] = part.value;
      return acc;
    }, {});
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return (asUtc - instant.getTime()) / 60_000;
}

/**
 * Achado real (CMCRM-029, QA E2E Fase 1, 08/11/2026): `due_at` é `timestamptz` (ver
 * `formatDueAt` acima), mas o formulário só coleta uma data (`<input type="date">`, ex.
 * "2026-11-07") e a gravação fazia `new Date(value).toISOString()` — meia-noite UTC, que em
 * América/São Paulo (UTC-3) já é 21h do dia ANTERIOR. O defeito era na ESCRITA, não na
 * leitura. Esta função ancora o valor em meio-dia no fuso do negócio, não em meia-noite UTC.
 */
/** Data (AAAA-MM-DD) do prazo gravado, no fuso do negócio, para preencher o campo de data. */
export function isoToDateOnly(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

export function dateOnlyToIsoBusinessNoon(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const naiveNoonUtc = new Date(`${value}T12:00:00.000Z`);
  const offsetMinutes = timeZoneOffsetMinutes(naiveNoonUtc, BUSINESS_TIME_ZONE);
  return new Date(naiveNoonUtc.getTime() - offsetMinutes * 60_000).toISOString();
}

export interface RelatedInfo {
  label: string;
  to: string | undefined;
}

export function relatedInfo(task: TaskDto): RelatedInfo {
  if (task.opportunityId)
    return {
      label: task.opportunityName ?? "Oportunidade",
      to: `/app/opportunities/${task.opportunityId}`,
    };
  if (task.companyId)
    return { label: task.companyName ?? "Empresa", to: `/app/companies/${task.companyId}` };
  if (task.personId)
    return { label: task.personName ?? "Pessoa", to: `/app/people/${task.personId}` };
  return { label: "—", to: undefined };
}
