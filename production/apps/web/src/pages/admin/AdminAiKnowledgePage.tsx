import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, EmptyState, Input, SectionCard, SkeletonStack, Textarea } from "./ui.js";
import {
  createKnowledgeEntry,
  listKnowledgeEntries,
  updateKnowledgeEntry,
  type KnowledgeEntryDto,
} from "../../api/ai.js";
import { getAiGovernanceStatus } from "../../api/billing.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

/**
 * `/app/admin/ai/knowledge` (Fase 10, doc 10 §3) — era `StubPage`. CRUD real da base de
 * conhecimento corporativo curado (doc 01 §10.4 "bases de conhecimento").
 *
 * CMCRM-053 (QA F2, 08/11/2026): a tela prometia grounding ATIVO pelos agentes — falso. A
 * entrada é só gravada (ILIKE textual, `ai-knowledge.service.ts` `findRelevant()`, busca
 * vetorial real "fica para trabalho futuro"), `findRelevant()` não é chamado por NENHUM agente
 * (nenhuma tool de conhecimento no catálogo, `agent-catalog.ts`), e o grounding de verdade
 * também dependeria do add-on `ia_kb` (`getAiGovernanceStatus`), que pode não estar habilitado.
 * A tela agora avisa os dois antes de qualquer promessa, e cada entrada mostra "Pendente de
 * indexação", nunca "Ativa" — honestidade sobre o que ainda não existe, não falta de curadoria.
 * Restrito ao Administrador da Organização (mesmo padrão de `commercial-rules`) — doc 01 §8.7:
 * "conhecimento corporativo exige curadoria".
 */
export function AdminAiKnowledgePage() {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [source, setSource] = useState("");
  const [saving, setSaving] = useState(false);

  const governanceQuery = useAsyncData(() => getAiGovernanceStatus(), []);
  const iaKbHabilitado = governanceQuery.data?.ia_kb_enabled ?? false;

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar". `entriesQuery.refetch()` substitui
   * `setGeneration((g) => g + 1)` em `handleCreate`/`handleArchiveToggle`.
   */
  const entriesQuery = useAsyncData<KnowledgeEntryDto[]>(async () => {
    try {
      return await listKnowledgeEntries();
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "o conhecimento"), { cause: err });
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
      <AdminLayout active="ia-conhecimento" title="Conhecimento" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-conhecimento"
      title="Conhecimento"
      publishTitle
      description="Base de conhecimento corporativo curado (doc 01 §10.4) — fica pronta para grounding; hoje nenhum agente consulta este conteúdo."
    >
      <div
        role="status"
        className="rounded-lg border border-dashed border-border bg-neutral-50 px-3.5 py-2.5 font-sans type-aux text-text-soft"
      >
        Nenhum agente tem ferramenta de consulta a esta base ainda, e a busca vetorial real
        (embeddings) fica para trabalho futuro — a entrada é gravada, mas sem efeito sobre a
        resposta de nenhum agente. Quando essas duas existirem, o grounding real também vai depender
        do add-on <strong>ia_kb</strong>, que{" "}
        {iaKbHabilitado ? "já está habilitado" : "não está habilitado"} para esta instalação
        (Administração → Subscrição).
      </div>

      <SectionCard title="Nova entrada" headingLevel={3} bodyClassName="flex flex-col gap-2">
        <Input
          id="knowledge-title"
          placeholder="Título"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Textarea
          id="knowledge-content"
          placeholder="Conteúdo"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={3}
        />
        <Input
          id="knowledge-source"
          placeholder="Fonte (opcional)"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        {error ? <InlineError message={error} /> : null}
        <Button
          variant="primary"
          className="self-start"
          disabled={saving}
          onClick={() => void handleCreate()}
        >
          {saving ? "Salvando…" : "Adicionar entrada"}
        </Button>
      </SectionCard>

      {entries.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nenhuma entrada de conhecimento ainda"
          description="Adicione a primeira entrada acima."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-4 py-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="type-card-title text-text">{entry.title}</div>
                <Badge variant={entry.archivedAt ? "inactive" : "warning"}>
                  {entry.archivedAt ? "Arquivada" : "Pendente de indexação"}
                </Badge>
              </div>
              <p className="font-sans type-aux text-text-soft">{entry.content}</p>
              {entry.source ? (
                <p className="type-aux text-text-muted">Fonte: {entry.source}</p>
              ) : null}
              <div>
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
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
