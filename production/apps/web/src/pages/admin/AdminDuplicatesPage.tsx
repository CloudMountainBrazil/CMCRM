import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, Dialog, EmptyState, SkeletonStack, Tabs } from "design-system";
import { Building2, Users } from "lucide-react";

import { ApiError } from "../../api/client.js";
import {
  getCompanyMergePreview,
  getPersonMergePreview,
  listCompanyDedupCandidates,
  listPersonDedupCandidates,
  mergeCompanies,
  mergePeople,
  undoEntityMerge,
  type DedupCandidateDto,
  type MergeEntityTable,
  type MergePreviewDto,
} from "../../api/dedup.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatPercentFromRatio } from "../../shared/number.js";

const REASON_LABEL: Record<DedupCandidateDto["reason"], string> = {
  cnpj_igual: "CNPJ igual",
  nome_similar: "Nome muito similar",
  email_igual: "E-mail igual",
};

function displayName(record: Record<string, unknown>): string {
  const name = record.name ?? record.title ?? record.id;
  return typeof name === "string" ? name : String(name);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.length === 0 ? "—" : value.join(", ");
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    return keys.length === 0 ? "—" : JSON.stringify(value);
  }
  if (typeof value === "string" && value.trim().length === 0) return "—";
  return String(value);
}

/** Campos técnicos que não interessam ao admin comparando dois registros visualmente. */
const HIDDEN_FIELDS = new Set([
  "id",
  "organization_id",
  "search_vector",
  "created_at",
  "updated_at",
]);

function recordEntries(record: Record<string, unknown>): [string, unknown][] {
  return Object.entries(record).filter(([key]) => !HIDDEN_FIELDS.has(key));
}

interface LastMergeInfo {
  mergeId: string;
  winnerTitle: string;
  loserTitle: string;
}

interface DedupSectionProps {
  entityTable: MergeEntityTable;
  noun: string;
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): banner de "última mesclagem"/desfazer, extraído de
 * `DedupSection` (cc55 → decomposto em 3 subcomponentes de return). Nenhuma marcação mudou.
 */
function MergeBanner({
  lastMerge,
  undoDone,
  undoing,
  onUndo,
}: {
  lastMerge: LastMergeInfo;
  undoDone: boolean;
  undoing: boolean;
  onUndo: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-ds border border-accent bg-mist px-3.5 py-2.5">
      <p className="font-sans text-[12.5px] text-text">
        {undoDone ? (
          <>
            Merge desfeito: <strong>{lastMerge.loserTitle}</strong> foi recriada.
          </>
        ) : (
          <>
            <strong>{lastMerge.loserTitle}</strong> foi mesclada em{" "}
            <strong>{lastMerge.winnerTitle}</strong>.
          </>
        )}
      </p>
      {!undoDone ? (
        <Button
          variant="secondary"
          className="h-7 px-2.5 text-xs"
          disabled={undoing}
          onClick={onUndo}
        >
          {undoing ? "Desfazendo…" : "Desfazer"}
        </Button>
      ) : null}
    </div>
  );
}

/** Lista de candidatos (ou skeleton/erro/vazio) — extraído de `DedupSection`. */
function CandidateList({
  loading,
  loadError,
  candidates,
  noun,
  onCompare,
}: {
  loading: boolean;
  loadError: string | null;
  candidates: DedupCandidateDto[];
  noun: string;
  onCompare: (candidate: DedupCandidateDto) => void;
}) {
  if (loading) return <SkeletonStack widths={["40%", "80%", "60%"]} />;
  if (loadError) return <InlineError message={loadError} className="text-[12.5px]" />;
  if (candidates.length === 0) {
    return (
      <EmptyState
        title={`Nenhuma ${noun} duplicada encontrada`}
        description="A heurística determinística (CNPJ/e-mail igual ou nome muito similar) não encontrou pares candidatos agora."
      />
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {candidates.map((candidate) => (
        <div
          key={`${candidate.a.id}:${candidate.b.id}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-ds border border-border bg-surface px-3.5 py-3"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-sans text-[13px] text-text">
              <strong>{displayName(candidate.a)}</strong> ↔{" "}
              <strong>{displayName(candidate.b)}</strong>
            </span>
            <span className="flex items-center gap-1.5 font-sans text-[11px] text-text-muted">
              <Badge variant={candidate.reason === "nome_similar" ? "warning" : "inactive"}>
                {REASON_LABEL[candidate.reason]}
              </Badge>
              {candidate.score !== null
                ? `similaridade ${formatPercentFromRatio(candidate.score)}`
                : null}
            </span>
          </div>
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            onClick={() => onCompare(candidate)}
          >
            Comparar
          </Button>
        </div>
      ))}
    </div>
  );
}

/** Corpo do preview de merge dentro do Dialog — extraído de `DedupSection`. */
function ComparePreview({
  previewLoading,
  previewError,
  preview,
  willChangeFields,
  actionError,
  merging,
  onCancel,
  onConfirm,
}: {
  previewLoading: boolean;
  previewError: string | null;
  preview: MergePreviewDto | null;
  willChangeFields: MergePreviewDto["fieldChanges"];
  actionError: string | null;
  merging: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (previewLoading) return <SkeletonStack widths={["70%", "50%"]} />;
  if (previewError) return <InlineError message={previewError} className="text-[12.5px]" />;
  if (!preview) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <p className="rounded-ds border border-border bg-mist px-3 py-2 font-sans text-[11.5px] text-text-soft">
        {preview.rule}
      </p>

      <div>
        <h3 className="mb-1 font-sans text-[11.5px] font-semibold uppercase tracking-wide text-text-muted">
          Campos que vão mudar no vencedor
        </h3>
        {willChangeFields.length === 0 ? (
          <p className="font-sans text-[12.5px] text-text-soft">
            Nenhum — o vencedor já tem todos os campos preenchidos.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {willChangeFields.map((change) => (
              <li key={change.field} className="font-sans text-[12.5px] text-text">
                <strong>{change.field}</strong>: {displayValue(change.winnerValue)} →{" "}
                {displayValue(change.loserValue)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 font-sans text-[11.5px] font-semibold uppercase tracking-wide text-text-muted">
          Vínculos que serão reatribuídos
        </h3>
        {preview.refCounts.length === 0 ? (
          <p className="font-sans text-[12.5px] text-text-soft">
            Nenhum — a perdedora não tem nenhum vínculo hoje.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {preview.refCounts.map((ref) => (
              <li key={`${ref.table}.${ref.column}`} className="font-sans text-[12.5px] text-text">
                <strong>{ref.count}</strong> em{" "}
                <code>
                  {ref.table}.{ref.column}
                </code>
              </li>
            ))}
          </ul>
        )}
      </div>

      {actionError ? <InlineError message={actionError} /> : null}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={merging}>
          Cancelar
        </Button>
        <Button onClick={onConfirm} disabled={merging}>
          {merging ? "Mesclando…" : "Confirmar merge"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Uma seção (empresas OU pessoas) da tela de Duplicatas — doc 14 Fase 7, a frente mais
 * sensível: candidatos vêm de heurística determinística real (CNPJ/e-mail igual ou nome muito
 * similar via `pg_trgm`), o preview é OBRIGATÓRIO antes de qualquer merge (nunca há um botão
 * de merge fora do fluxo de comparação), e depois de mesclar a única ação oferecida
 * imediatamente é "Desfazer" — reversão real via `POST /entity-merges/:id/undo`, não um toast
 * cosmético (o design-system tem um `Toast` genérico sem slot de ação; um banner inline com
 * botão é mais direto que adotar o `ToastProvider` global só para isto).
 */
export function DedupSection({ entityTable, noun }: DedupSectionProps) {
  const listCandidates =
    entityTable === "companies" ? listCompanyDedupCandidates : listPersonDedupCandidates;
  const getPreview = entityTable === "companies" ? getCompanyMergePreview : getPersonMergePreview;
  const mergeFn = entityTable === "companies" ? mergeCompanies : mergePeople;

  const [compareCandidate, setCompareCandidate] = useState<DedupCandidateDto | null>(null);
  const [swapped, setSwapped] = useState(false);
  const [merging, setMerging] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [lastMerge, setLastMerge] = useState<LastMergeInfo | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [undoDone, setUndoDone] = useState(false);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com contador `generation` manual
   * para `useAsyncData` (`shared/useAsyncData.ts`) — caso puro de "buscar ao montar/quando
   * dependências mudam". `refetch()` do hook substitui o `setGeneration((g) => g + 1)`
   * original em `confirmMerge`/`handleUndo`.
   */
  const candidatesQuery = useAsyncData<DedupCandidateDto[]>(async () => {
    try {
      return await listCandidates();
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "os candidatos"), { cause: err });
    }
  }, [entityTable]);
  const candidates = candidatesQuery.data ?? [];
  const loading = candidatesQuery.loading;
  const loadError = candidatesQuery.error?.message ?? null;

  const winner = compareCandidate ? (swapped ? compareCandidate.b : compareCandidate.a) : null;
  const loser = compareCandidate ? (swapped ? compareCandidate.a : compareCandidate.b) : null;

  /**
   * Migrado pelo mesmo motivo do `candidatesQuery` acima. `openCompare`/`closeCompare` não
   * precisam mais zerar `preview`/`previewError` manualmente: trocar `winner`/`loser` já é
   * uma mudança de dependência do hook, que reresseta `loading`/`error` sozinho (mesmo
   * padrão de ajuste de estado durante o render que o próprio `useAsyncData` documenta).
   */
  const previewQuery = useAsyncData<MergePreviewDto | null>(async () => {
    if (!winner || !loser) return null;
    try {
      return await getPreview(String(winner.id), String(loser.id));
    } catch (err) {
      throw new Error(err instanceof ApiError ? err.message : "Não foi possível gerar o preview.", {
        cause: err,
      });
    }
  }, [winner?.id, loser?.id]);
  const preview = previewQuery.data;
  const previewLoading = previewQuery.loading;
  const previewError = previewQuery.error?.message ?? null;

  function openCompare(candidate: DedupCandidateDto) {
    setCompareCandidate(candidate);
    setSwapped(false);
    setActionError(null);
  }

  function closeCompare() {
    setCompareCandidate(null);
  }

  async function confirmMerge() {
    if (!winner || !loser) return;
    setMerging(true);
    setActionError(null);
    try {
      const result = await mergeFn(String(winner.id), String(loser.id));
      setLastMerge({
        mergeId: result.mergeId,
        winnerTitle: displayName(winner),
        loserTitle: displayName(loser),
      });
      setUndoDone(false);
      closeCompare();
      candidatesQuery.refetch();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível mesclar.");
    } finally {
      setMerging(false);
    }
  }

  async function handleUndo() {
    if (!lastMerge) return;
    setUndoing(true);
    try {
      await undoEntityMerge(lastMerge.mergeId);
      setUndoDone(true);
      candidatesQuery.refetch();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível desfazer o merge.");
    } finally {
      setUndoing(false);
    }
  }

  const willChangeFields = preview?.fieldChanges.filter((c) => c.willChange) ?? [];

  return (
    <div className="flex flex-col gap-3">
      {lastMerge ? (
        <MergeBanner
          lastMerge={lastMerge}
          undoDone={undoDone}
          undoing={undoing}
          onUndo={handleUndo}
        />
      ) : null}

      {actionError ? (
        <InlineError message={actionError} variant="banner" className="text-[12px]" />
      ) : null}

      <CandidateList
        loading={loading}
        loadError={loadError}
        candidates={candidates}
        noun={noun}
        onCompare={openCompare}
      />

      <Dialog
        open={compareCandidate !== null}
        onOpenChange={(next) => {
          if (!next) closeCompare();
        }}
        title="Comparar e mesclar"
        description="O merge só executa depois de você revisar a prévia abaixo. É destrutivo, mas reversível logo em seguida."
        className="max-w-[640px]"
      >
        {winner && loser ? (
          <div className="flex flex-col gap-3.5">
            <div className="grid grid-cols-2 gap-3">
              <CompareCard
                title="Vencedora (fica com este registro)"
                record={winner}
                isWinner
                onChoose={undefined}
              />
              <CompareCard
                title="Perdedora (será apagada, reversível)"
                record={loser}
                isWinner={false}
                onChoose={() => setSwapped((s) => !s)}
              />
            </div>

            <ComparePreview
              previewLoading={previewLoading}
              previewError={previewError}
              preview={preview}
              willChangeFields={willChangeFields}
              actionError={actionError}
              merging={merging}
              onCancel={closeCompare}
              onConfirm={confirmMerge}
            />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function CompareCard({
  title,
  record,
  isWinner,
  onChoose,
}: {
  title: string;
  record: Record<string, unknown>;
  isWinner: boolean;
  onChoose: (() => void) | undefined;
}) {
  return (
    <div
      className={
        "flex flex-col gap-1.5 rounded-ds border p-3 " +
        (isWinner ? "border-accent bg-mist" : "border-border bg-surface")
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-sans text-[13px] font-semibold text-text">{title}</span>
        {onChoose ? (
          <Button variant="ghost" className="h-6 px-2 text-[11px]" onClick={onChoose}>
            Usar esta como vencedora
          </Button>
        ) : null}
      </div>
      <span className="font-sans text-[13px] font-semibold text-text">{displayName(record)}</span>
      <dl className="flex flex-col gap-0.5">
        {recordEntries(record).map(([key, value]) => (
          <div key={key} className="flex justify-between gap-2 font-sans text-[11.5px]">
            <dt className="text-text-muted">{key}</dt>
            <dd className="truncate text-right text-text-soft">{displayValue(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * `/app/admin/duplicates` (doc 14 Fase 7) — deduplicação assistida de empresas e pessoas.
 * Determinística (sem IA): candidatos vêm de CNPJ normalizado igual/e-mail igual ou
 * `similarity()` do `pg_trgm` (mesmo threshold do backend). Nunca há merge de um clique —
 * sempre Comparar → preview → Confirmar, e a opção de Desfazer aparece imediatamente após.
 */
export function AdminDuplicatesPage() {
  return (
    <AdminLayout
      active="duplicatas"
      title="Duplicatas"
      description="Candidatos a registro duplicado, com preview obrigatório e merge reversível."
    >
      <Tabs
        ariaLabel="Abas de duplicatas"
        defaultValue="empresas"
        items={[
          {
            value: "empresas",
            label: "Empresas",
            icon: <Building2 />,
            content: <DedupSection entityTable="companies" noun="empresa" />,
          },
          {
            value: "pessoas",
            label: "Pessoas",
            icon: <Users />,
            content: <DedupSection entityTable="people" noun="pessoa" />,
          },
        ]}
      />
    </AdminLayout>
  );
}
