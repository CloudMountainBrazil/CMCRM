import type { BadgeVariant } from "design-system";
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
