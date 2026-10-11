import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, SkeletonStack } from "./ui.js";
import {
  listUndoableAiActions,
  undoAiAction,
  type AiActionUndoLogDto,
} from "../../api/ai-actions.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";

const ENTITY_LABEL: Record<string, string> = {
  tasks: "Tarefa",
  people: "Contato",
  account_objections: "Objeção",
  opportunities: "Oportunidade",
  leads: "Lead",
};

const ACTION_LABEL: Record<string, string> = {
  create_task: "Tarefa criada",
  create_meeting_action_items: "Item de ação de reunião",
  sync_meeting_to_crm: "Sincronização de reunião com o CRM",
  mark_opportunity_at_risk: "Risco marcado na oportunidade",
  update_lead_field: "Campo do lead atualizado",
  draft_communication_reply: "Resposta/ação de comunicação",
};

/** Resumo curto e honesto a partir do `undoPayload` — cada `entityTable`/formato tem seu próprio shape (ver `ai-actions.service.ts`). */
function describe(entry: AiActionUndoLogDto): string {
  const payload = entry.undoPayload;
  if (entry.entityTable === "opportunities") {
    if (typeof payload.fromStageId === "string" && typeof payload.toStageId === "string") {
      return "Mudança de etapa da oportunidade";
    }
    if (typeof payload.addedRisk === "string") {
      return `Risco adicionado: "${payload.addedRisk}"`;
    }
  }
  if (entry.entityTable === "leads" && typeof payload.field === "string") {
    return `Campo "${payload.field}" do lead atualizado`;
  }
  if (entry.entityTable === "people" && typeof payload.field === "string") {
    return `Campo "${payload.field}" do contato atualizado (não desfazível automaticamente)`;
  }
  return ACTION_LABEL[entry.actionType] ?? entry.actionType;
}

/**
 * `/app/admin/ai/actions` (Fase 7 do doc 14) — "Ações da IA recentes", lista geral com botão
 * "Desfazer" por linha (`POST /ai-actions/:id/undo`). Prioridade desta fase, em vez de
 * espalhar o botão em cada tela individual (tarefas/objeções/oportunidades) — decisão
 * registrada no fechamento: cobre o critério de aceite com uma tela só, mais simples de
 * construir e mais fácil de auditar tudo num lugar.
 */
export function AdminAiActionsPage() {
  const [actions, setActions] = useState<AiActionUndoLogDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listUndoableAiActions()
      .then((data) => !cancelled && setActions(data))
      .catch((err) => !cancelled && setError(mensagemDeCarregamento(err, "as ações de IA")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [generation]);

  async function handleUndo(id: string) {
    setUndoingId(id);
    setRowError((prev) => ({ ...prev, [id]: "" }));
    try {
      await undoAiAction(id);
      setGeneration((g) => g + 1);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [id]: err instanceof ApiError ? err.message : "Não foi possível desfazer esta ação.",
      }));
    } finally {
      setUndoingId(null);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="ia-acoes" title="Ações da IA recentes" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-acoes"
      title="Ações da IA recentes"
      publishTitle
      description="Todo efeito real de IA aprovado (tarefa criada, contato criado, objeção registrada, etapa movida, campo atualizado) — desfaça em um clique enquanto ninguém mais tiver mexido no registro."
    >
      {error ? <InlineError message={error} /> : null}

      {actions.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nada para desfazer"
          description="Toda ação real de IA já foi desfeita, ou nenhuma foi executada ainda."
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {actions.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="inactive">
                    {ENTITY_LABEL[entry.entityTable] ?? entry.entityTable}
                  </Badge>
                  <span className="font-sans text-xs text-text">{describe(entry)}</span>
                </div>
                <Button
                  variant="secondary"
                  className="h-7 px-3 text-[11px]"
                  disabled={undoingId === entry.id}
                  onClick={() => void handleUndo(entry.id)}
                >
                  {undoingId === entry.id ? "Desfazendo…" : "Desfazer"}
                </Button>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                {entry.performedByUserName ? `Aprovado por ${entry.performedByUserName} · ` : ""}
                {formatEventTimestamp(entry.createdAt)}
              </span>
              {rowError[entry.id] ? (
                <InlineError message={rowError[entry.id]!} className="text-[11px]" />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </AdminLayout>
  );
}
