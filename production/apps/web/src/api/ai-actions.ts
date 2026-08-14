import { apiGet, apiPost } from "./client.js";

/**
 * Fase 7 do doc 14 — cliente de `GET /ai-actions/undoable` e `POST /ai-actions/:id/undo`
 * (mecanismo real de "desfazer ação de IA", `ai_action_undo_log`). `undoPayload` é o `jsonb`
 * bruto gravado pelo backend — o formato varia por `actionType`/`entityTable` (ver
 * `ai-actions.service.ts`), a tela só usa os campos que reconhece e mostra o resto como apoio.
 */
export interface AiActionUndoLogDto {
  id: string;
  aiRunId: string | null;
  approvalId: string | null;
  actionType: string;
  entityTable: string;
  entityId: string;
  undoPayload: Record<string, unknown>;
  performedByUserId: string | null;
  performedByUserName: string | null;
  undoneAt: string | null;
  undoneByUserId: string | null;
  createdAt: string;
}

export interface ListUndoableFilter {
  entityTable?: string;
  entityId?: string;
}

export function listUndoableAiActions(
  filter: ListUndoableFilter = {},
): Promise<AiActionUndoLogDto[]> {
  const params = new URLSearchParams();
  if (filter.entityTable) params.set("entityTable", filter.entityTable);
  if (filter.entityId) params.set("entityId", filter.entityId);
  const qs = params.toString();
  const suffix = qs ? `?${qs}` : "";
  return apiGet(`/ai-actions/undoable${suffix}`);
}

export function undoAiAction(id: string): Promise<AiActionUndoLogDto> {
  return apiPost(`/ai-actions/${id}/undo`);
}
