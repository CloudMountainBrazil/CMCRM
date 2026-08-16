import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, EmptyState, SkeletonStack } from "design-system";
import {
  createKnowledgeEntry,
  listKnowledgeEntries,
  updateKnowledgeEntry,
  type KnowledgeEntryDto,
} from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

/**
 * `/app/admin/ai/knowledge` (Fase 10, doc 10 §3) — era `StubPage`. CRUD real da base de
 * conhecimento corporativo curado (doc 01 §10.4 "bases de conhecimento") — consumida como
 * grounding pelos agentes (`ai-agents`, retrieval textual simples, ver `ai-knowledge.
 * service.ts`). Restrito ao Administrador da Organização (mesmo padrão de `commercial-
 * rules`) — doc 01 §8.7: "conhecimento corporativo exige curadoria".
 */
export function AdminAiKnowledgePage() {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [source, setSource] = useState("");
  const [saving, setSaving] = useState(false);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar". `entriesQuery.refetch()` substitui
   * `setGeneration((g) => g + 1)` em `handleCreate`/`handleArchiveToggle`.
   */
  const entriesQuery = useAsyncData<KnowledgeEntryDto[]>(async () => {
    try {
      return await listKnowledgeEntries();
    } catch (err) {
      throw new Error(
        err instanceof ApiError ? err.message : "Não foi possível carregar o conhecimento.",
        { cause: err },
      );
    }
  }, []);
  const entries = entriesQuery.data ?? [];
  const loading = entriesQuery.loading;
  const [error, setError] = useState<string | null>(null);
  const [prevEntriesQueryError, setPrevEntriesQueryError] = useState(entriesQuery.error);
  if (entriesQuery.error !== prevEntriesQueryError) {
    setPrevEntriesQueryError(entriesQuery.error);
    setError(entriesQuery.error?.message ?? null);
  }

  async function handleCreate() {
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await createKnowledgeEntry({ title, content, source: source || undefined });
      setTitle("");
      setContent("");
      setSource("");
      entriesQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a entrada.");
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveToggle(entry: KnowledgeEntryDto) {
    try {
      await updateKnowledgeEntry(entry.id, { archived: !entry.archivedAt });
      entriesQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a entrada.");
    }
  }

  if (loading) {
    return (
      <AdminLayout active="ia-conhecimento" title="Conhecimento">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-conhecimento"
      title="Conhecimento"
      description="Base de conhecimento corporativo curado (doc 01 §10.4) — usada como grounding real pelos agentes de IA."
    >
      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Nova entrada
        </h4>
        <input
          id="knowledge-title"
          placeholder="Título"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
        />
        <textarea
          id="knowledge-content"
          placeholder="Conteúdo"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={3}
          className="rounded-ds border border-border bg-surface px-3 py-2 font-sans text-sm text-text"
        />
        <input
          id="knowledge-source"
          placeholder="Fonte (opcional)"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
        />
        {error ? <InlineError message={error} /> : null}
        <Button
          variant="primary"
          className="self-start"
          disabled={saving}
          onClick={() => void handleCreate()}
        >
          {saving ? "Salvando…" : "Adicionar"}
        </Button>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          title="Nenhuma entrada de conhecimento ainda"
          description="Adicione a primeira entrada acima."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-4 py-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-sans text-[13px] font-semibold text-text">{entry.title}</div>
                <Badge variant={entry.archivedAt ? "inactive" : "success"}>
                  {entry.archivedAt ? "Arquivada" : "Ativa"}
                </Badge>
              </div>
              <p className="font-sans text-xs text-text-soft">{entry.content}</p>
              {entry.source ? (
                <p className="font-sans text-[11px] text-text-muted">Fonte: {entry.source}</p>
              ) : null}
              <div>
                <Button
                  variant="secondary"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => void handleArchiveToggle(entry)}
                >
                  {entry.archivedAt ? "Reativar" : "Arquivar"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </AdminLayout>
  );
}
