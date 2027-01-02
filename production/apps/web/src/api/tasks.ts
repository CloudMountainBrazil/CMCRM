import { apiGet, apiPatch, apiPost } from "./client.js";

export const BULK_TASK_ACTIONS = ["complete", "reassign", "set-priority"] as const;
export type BulkTaskAction = (typeof BULK_TASK_ACTIONS)[number];

export interface BulkTaskActionPayload {
  ids: string[];
  action: BulkTaskAction;
  assigneeUserId?: string;
  priority?: TaskPriority;
}

export interface BulkTaskActionResult {
  updated: number;
  /** Ids que vieram no pedido mas ficaram fora do escopo de visibilidade do viewer — nunca tocados. */
  skipped: string[];
}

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
  /** Decidido pelo servidor (regra única, fuso da empresa); vem em toda resposta de tarefa. */
  overdue?: boolean;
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
  /** Primeira resposta ao cliente, confirmada pelo BDM. */
  firstResponseAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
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
  /**
   * CRM-L5: chave de idempotência (UUID) gerada pela tela, uma por abertura do diálogo. O mesmo
   * pedido repetido (duplo clique, reenvio) devolve a tarefa já criada em vez de criar outra.
   */
  clientRequestId?: string;
}

export type UpdateTaskPayload = Partial<Omit<CreateTaskPayload, "clientRequestId" | "dueAt">> & {
  /** `null` tira o prazo. */
  dueAt?: string | null;
  status?: TaskStatus;
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin); incondicional para tarefa. */
  archived?: boolean;
};

export function listTasks(params?: {
  companyId?: string;
  opportunityId?: string;
  personId?: string;
  status?: TaskStatus;
  includeArchived?: boolean;
}): Promise<TaskDto[]> {
  const query = new URLSearchParams();
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  if (params?.personId) query.set("personId", params.personId);
  if (params?.status) query.set("status", params.status);
  if (params?.includeArchived) query.set("includeArchived", "true");
  const qs = query.toString();
  return apiGet(`/tasks${qs ? "?" + qs : ""}`);
}

export type TaskScope = "organizacao" | "equipe" | "carteira";

/**
 * U-CRMB-20 (QA F3, 09/11/2026, CMCRM-047): recorte de visibilidade aplicado a `listTasks`
 * para o perfil do usuário autenticado — a tela usa isto só para escolher o rótulo certo do
 * KPI "Tarefas" ("da organização"/"da sua equipe"/"na sua carteira"), nunca para filtrar.
 */
export function getTaskScope(): Promise<{ scope: TaskScope }> {
  return apiGet("/tasks/scope");
}

export function createTask(payload: CreateTaskPayload, chave?: string): Promise<TaskDto> {
  return apiPost("/tasks", payload, chave);
}

export function updateTask(id: string, payload: UpdateTaskPayload): Promise<TaskDto> {
  return apiPatch(`/tasks/${id}`, payload);
}

export function completeTask(id: string): Promise<TaskDto> {
  return apiPatch(`/tasks/${id}/complete`);
}

/**
 * `PATCH /tasks/bulk` (doc 14 Fase 7) — ação em massa real da seleção múltipla de
 * `TasksPage` (`DataTable` `selectable`). O backend filtra pelo escopo real do viewer;
 * `skipped` reporta os ids que vieram no pedido mas ficaram fora do escopo — a UI usa isso
 * para dizer honestamente que nem tudo foi aplicado, nunca finge sucesso total.
 */
export function bulkUpdateTasks(payload: BulkTaskActionPayload): Promise<BulkTaskActionResult> {
  return apiPatch("/tasks/bulk", payload);
}

export interface ResumoDeDesempenho {
  atraso: {
    base: number;
    noPrazo: number;
    comAtraso: number;
    emAtraso: number;
    percentual: number | null;
  };
  resposta: { respondidas: number; pendentes: number; medianaMinutosUteis: number | null };
}

export interface LinhaDeDesempenhoDto {
  id: string;
  titulo: string;
  responsavelId: string | null;
  responsavel: string | null;
  cliente: string | null;
  prazo: string | null;
  vencimento: "no-prazo" | "com-atraso" | "em-atraso" | null;
  resposta: { minutosUteis: number | null } | null;
}

export interface DesempenhoDto extends ResumoDeDesempenho {
  periodo: { from: string; to: string };
  porResponsavel: Array<
    ResumoDeDesempenho & { responsavelId: string | null; responsavel: string | null }
  >;
  detalhes: LinhaDeDesempenhoDto[];
  detalhesOmitidos: number;
}

export function getTaskPerformance(params: {
  from?: string;
  assigneeUserId?: string;
}): Promise<DesempenhoDto> {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.assigneeUserId) query.set("assigneeUserId", params.assigneeUserId);
  const texto = query.toString();
  const sufixo = texto ? "?" + texto : "";
  return apiGet(`/tasks/metrics/performance${sufixo}`);
}

export function confirmClientResponse(id: string, respondedAt?: string): Promise<TaskDto> {
  return apiPost(`/tasks/${id}/client-response`, respondedAt ? { respondedAt } : {});
}
