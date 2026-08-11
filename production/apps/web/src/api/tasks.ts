import { apiGet, apiPatch, apiPost } from "./client.js";

export type TaskPriority = "alta" | "media" | "baixa";
export type TaskStatus = "aberta" | "em-andamento" | "aguardando" | "concluida" | "cancelada";
export type TaskOrigin = "manual" | "ia" | "reuniao";

export interface TaskDto {
  id: string;
  title: string;
  description: string | null;
  assigneeUserId: string | null;
  assigneeUserName: string | null;
  priority: TaskPriority;
  dueAt: string | null;
  status: TaskStatus;
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  personId: string | null;
  personName: string | null;
  origin: TaskOrigin;
  createdByUserId: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MyDayTasksDto {
  overdue: TaskDto[];
  dueToday: TaskDto[];
  generatedAt: string;
}

export interface CreateTaskPayload {
  title: string;
  description?: string;
  assigneeUserId?: string;
  priority?: TaskPriority;
  dueAt?: string;
  companyId?: string;
  opportunityId?: string;
  personId?: string;
  origin?: TaskOrigin;
}

export type UpdateTaskPayload = Partial<CreateTaskPayload> & { status?: TaskStatus };

export function listTasks(params?: {
  companyId?: string;
  opportunityId?: string;
  personId?: string;
  status?: TaskStatus;
}): Promise<TaskDto[]> {
  const query = new URLSearchParams();
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  if (params?.personId) query.set("personId", params.personId);
  if (params?.status) query.set("status", params.status);
  const qs = query.toString();
  return apiGet(`/tasks${qs ? `?${qs}` : ""}`);
}

export function getTask(id: string): Promise<TaskDto> {
  return apiGet(`/tasks/${id}`);
}

export function createTask(payload: CreateTaskPayload): Promise<TaskDto> {
  return apiPost("/tasks", payload);
}

export function updateTask(id: string, payload: UpdateTaskPayload): Promise<TaskDto> {
  return apiPatch(`/tasks/${id}`, payload);
}

export function completeTask(id: string): Promise<TaskDto> {
  return apiPatch(`/tasks/${id}/complete`);
}

/**
 * Painel "Tarefas" de Meu Dia (doc 10 §3, Fase 4) — consumido via polling real
 * (`useMyDayTasks`, `TodayPage`), nunca WebSocket ad-hoc (doc 06 §3.2).
 */
export function getMyDayTasks(): Promise<MyDayTasksDto> {
  return apiGet("/tasks/me/day");
}
