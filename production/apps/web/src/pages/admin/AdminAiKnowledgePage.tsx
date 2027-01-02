import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  SectionCard,
  SkeletonStack,
  Tabs,
  Textarea,
} from "./ui.js";
import {
  createKnowledgeEntry,
  listKnowledgeEntries,
  updateKnowledgeEntry,
  type KnowledgeEntryDto,
} from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Acoes } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

interface EditDraft {
  title: string;
  content: string;
  source: string;
}

/**
 * `/app/admin/ai/knowledge` (Fase 10, doc 10 §3) — era `StubPage`. CRUD real da base de
 * conhecimento corporativo curado (doc 01 §10.4 "bases de conhecimento").
 *
 * CMCRM-053 (QA F2, 08/11/2026): a tela prometia grounding ATIVO pelos agentes — falso. A
 * entrada é só gravada (ILIKE textual, `ai-knowledge.service.ts` `findRelevant()`, busca
 * vetorial real "fica para trabalho futuro"), e `findRelevant()` não é chamado por NENHUM agente
 * (nenhuma tool de conhecimento no catálogo, `agent-catalog.ts`). A tela agora avisa isso antes
 * de qualquer promessa, e cada entrada mostra "Pendente de indexação", nunca "Ativa" —
 * honestidade sobre o que ainda não existe, não falta de curadoria. U-INT-09-cmcrm (QA F2,
 * 08/11/2026, INT-008/INT-017): a frase sobre o grounding real "também depender do add-on
 * ia_kb" saiu daqui — a IA gerenciada é BASE do produto (CMSaaS Fase 11), nunca um add-on que
 * possa estar desabilitado.
 * U-CRMB-09 (QA F3, 09/11/2026, CMCRM-054/CMCRM-061): o formulário não avisava campo
 * obrigatório ausente (clicar em "Adicionar entrada" vazio não fazia nada, sem mensagem) e a
 * lista não tinha ação "Editar" apesar do `PATCH /:id` já aceitar título/conteúdo/fonte; e a
 * entrada arquivada desaparecia sem jeito de voltar a vê-la, apesar do serviço já aceitar
 * `includeArchived` e `PATCH { archived: false }` (reativar). As abas "Ativas"/"Arquivadas"
 * usam a mesma rota com `includeArchived`, e "Editar"/"Reativar" só ligam UI a rota que já
 * existia.
 * Restrito ao Administrador da Organização (mesmo padrão de `commercial-rules`) — doc 01 §8.7:
 * "conhecimento corporativo exige curadoria".
 */
export function AdminAiKnowledgePage() {
  const criar = useChaveDeCriacao();
  const { pedir, dialogo } = useConfirmacao();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [source, setSource] = useState("");
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [editingEntry, setEditingEntry] = useState<KnowledgeEntryDto | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft>({ title: "", content: "", source: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar". `entriesQuery.refetch()` substitui
   * `setGeneration((g) => g + 1)` em `handleCreate`/`handleArchiveToggle`.
   */
  const entriesQuery = useAsyncData<KnowledgeEntryDto[]>(async () => {
    try {
      return await listKnowledgeEntries(showArchived);
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "o conhecimento"), { cause: err });
    }
  }, [showArchived]);
  const entries = entriesQuery.data ?? [];
  const loading = entriesQuery.loading;
  const [error, setError] = useState<string | null>(null);
  const [prevEntriesQueryError, setPrevEntriesQueryError] = useState(entriesQuery.error);
  if (entriesQuery.error !== prevEntriesQueryError) {
    setPrevEntriesQueryError(entriesQuery.error);
    setError(entriesQuery.error?.message ?? null);
  }

  async function handleCreate() {
    if (!title.trim() || !content.trim()) {
      setError("O título e o conteúdo são obrigatórios.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await criar((chave) =>
        createKnowledgeEntry({ title, content, source: source || undefined }, chave),
      );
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

  function handleArchiveToggle(entry: KnowledgeEntryDto) {
    pedir({
      titulo: `${entry.archivedAt ? "Reativar" : "Arquivar"} "${entry.title}"`,
      texto: entry.archivedAt
        ? "O assistente volta a usar este texto."
        : "O assistente deixa de usar este texto. Ele continua guardado e pode ser reativado.",
      rotulo: entry.archivedAt ? "Reativar" : "Arquivar",
      acao: () => alternarArquivo(entry),
    });
  }

  async function alternarArquivo(entry: KnowledgeEntryDto) {
    try {
      await updateKnowledgeEntry(entry.id, { archived: !entry.archivedAt });
      entriesQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a entrada.");
    }
  }

  function openEdit(entry: KnowledgeEntryDto) {
    setEditDraft({ title: entry.title, content: entry.content, source: entry.source ?? "" });
    setEditError(null);
    setEditingEntry(entry);
  }

  async function submitEdit() {
    if (!editingEntry) return;
    if (!editDraft.title.trim() || !editDraft.content.trim()) {
      setEditError("O título e o conteúdo são obrigatórios.");
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await updateKnowledgeEntry(editingEntry.id, {
        title: editDraft.title,
        content: editDraft.content,
        source: editDraft.source || null,
      });
      setEditingEntry(null);
      entriesQuery.refetch();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : "Não foi possível salvar a edição.");
    } finally {
      setEditSaving(false);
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
      description="Base de conhecimento corporativo curado — hoje nenhum agente consulta este conteúdo."
    >
      <div
        role="status"
        className="rounded-lg border border-dashed border-border bg-neutral-50 px-3.5 py-2.5 font-sans type-aux text-text-soft"
      >
        Nenhum agente consulta esta base ainda, e a busca inteligente por significado fica para uma
        próxima etapa — a entrada é gravada, mas sem efeito sobre a resposta de nenhum agente.
      </div>

      <SectionCard
        title="Nova entrada"
        headingLevel={3}
        bodyClassName="formulario flex flex-col gap-2"
      >
        <Field label="Título" htmlFor="knowledge-title">
          <Input id="knowledge-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Conteúdo" htmlFor="knowledge-content">
          <Textarea
            id="knowledge-content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={3}
          />
        </Field>
        <Field label="Fonte (opcional)" htmlFor="knowledge-source">
          <Input id="knowledge-source" value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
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

      <Tabs
        ariaLabel="Filtro de entradas de conhecimento"
        value={showArchived ? "arquivadas" : "ativas"}
        onValueChange={(value) => setShowArchived(value === "arquivadas")}
        items={[
          {
            value: "ativas",
            label: "Ativas",
            content:
              entries.length === 0 && podeAfirmarVazio(error) ? (
                <EmptyState
                  title="Nenhuma entrada de conhecimento ainda"
                  description="Adicione a primeira entrada acima."
                />
              ) : (
                <KnowledgeEntryList
                  entries={entries}
                  onArchiveToggle={handleArchiveToggle}
                  onEdit={openEdit}
                />
              ),
          },
          {
            value: "arquivadas",
            label: "Arquivadas",
            content:
              entries.filter((entry) => entry.archivedAt).length === 0 &&
              podeAfirmarVazio(error) ? (
                <EmptyState
                  title="Nenhuma entrada arquivada"
                  description="Entradas arquivadas aparecem aqui, com a opção de reativar."
                />
              ) : (
                <KnowledgeEntryList
                  entries={entries.filter((entry) => entry.archivedAt)}
                  onArchiveToggle={handleArchiveToggle}
                  onEdit={openEdit}
                />
              ),
          },
        ]}
      />

      <Dialog
        tamanho="curto"
        open={editingEntry !== null}
        onOpenChange={(open) => !open && setEditingEntry(null)}
        title="Editar entrada"
      >
        <div className="flex flex-col gap-3">
          <Field label="Título" htmlFor="knowledge-edit-title">
            <Input
              id="knowledge-edit-title"
              value={editDraft.title}
              onChange={(e) => setEditDraft((draft) => ({ ...draft, title: e.target.value }))}
            />
          </Field>
          <Field label="Conteúdo" htmlFor="knowledge-edit-content">
            <Textarea
              id="knowledge-edit-content"
              value={editDraft.content}
              onChange={(e) => setEditDraft((draft) => ({ ...draft, content: e.target.value }))}
              rows={3}
            />
          </Field>
          <Field label="Fonte (opcional)" htmlFor="knowledge-edit-source">
            <Input
              id="knowledge-edit-source"
              value={editDraft.source}
              onChange={(e) => setEditDraft((draft) => ({ ...draft, source: e.target.value }))}
            />
          </Field>
          {editError ? <InlineError message={editError} /> : null}
          <Acoes
            rotulo="Salvar"
            enviando={editSaving}
            onConfirmar={() => void submitEdit()}
            onCancelar={() => setEditingEntry(null)}
          />
        </div>
      </Dialog>
      {dialogo}
    </AdminLayout>
  );
}

function KnowledgeEntryList({
  entries,
  onArchiveToggle,
  onEdit,
}: {
  entries: KnowledgeEntryDto[];
  onArchiveToggle: (entry: KnowledgeEntryDto) => void;
  onEdit: (entry: KnowledgeEntryDto) => void;
}) {
  return (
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
          {entry.source ? <p className="type-aux text-text-muted">Fonte: {entry.source}</p> : null}
          <div className="flex gap-1.5">
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => onEdit(entry)}
            >
              Editar
            </Button>
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => onArchiveToggle(entry)}
            >
              {entry.archivedAt ? "Reativar" : "Arquivar"}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
