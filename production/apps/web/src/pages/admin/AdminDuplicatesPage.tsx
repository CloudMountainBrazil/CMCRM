import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { Badge, Button, Dialog, EmptyState, SkeletonStack, Tabs } from "./ui.js";
import { Building2, Users } from "lucide-react";

import { ApiError } from "../../api/client.js";
import {
  getCompanyMergePreview,
  getPersonMergePreview,
  listCompanyDedupCandidates,
  listPersonDedupCandidates,
  listRecentMerges,
  mergeCompanies,
  mergePeople,
  undoEntityMerge,
  type DedupCandidateDto,
  type MergeEntityTable,
  type MergePreviewDto,
} from "../../api/dedup.js";
import { AdminLayout } from "./AdminLayout.js";
import { NOME_DO_CAMPO, NOME_DO_VINCULO, valorTraduzido } from "./nomesDaBase.js";
import { listUsers } from "../../api/users-teams.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatPercentFromRatio } from "../../shared/number.js";

const REASON_LABEL: Record<DedupCandidateDto["reason"], string> = {
  cnpj_igual: "CNPJ igual",
  nome_similar: "Nome muito similar",
  email_igual: "E-mail igual",
};

function displayName(record: Record<string, unknown>): string {
  const name = record.name ?? record.title;
  return typeof name === "string" && name.trim() ? name : "Registro sem nome";
}

function valorDoCampo(campo: string, value: unknown, pessoas: ReadonlyMap<string, string>): string {
  return valorTraduzido(campo, value, pessoas) ?? displayValue(value);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.length === 0 ? "—" : value.join(", ");
  if (typeof value === "object") {
    const simples = Object.values(value as object).filter(
      (item): item is string | number => typeof item === "string" || typeof item === "number",
    );
    return simples.length === 0 ? "—" : simples.join(", ");
  }
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "string" && value.trim().length === 0) return "—";
  return String(value);
}

/** Campos técnicos que não interessam ao admin comparando dois registros visualmente. */
const HIDDEN_FIELDS = new Set([
  "archived_at",
  "anonymized_at",
  "id",
  "organization_id",
  "search_vector",
  "created_at",
  "updated_at",
  "last_enrichment_run_id",
]);

function nomeDoCampo(campo: string): string {
  return NOME_DO_CAMPO[campo] ?? "Outro dado";
}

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
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent bg-mist px-3.5 py-2.5">
      <p className="type-aux text-text">
        {undoDone ? (
          <>
            Mesclagem desfeita: <strong>{lastMerge.loserTitle}</strong> foi recriada.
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
          className="px-2.5 py-1 type-button-sm"
          disabled={undoing}
          onClick={onUndo}
        >
          {undoing ? "Desfazendo…" : "Desfazer"}
        </Button>
      ) : null}
    </div>
  );
}

/** A espera diz o que está fazendo; se demorar, oferece repetir. */
function Procurando({ noun, onRetry }: { noun: string; onRetry: () => void }) {
  const [demorou, setDemorou] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDemorou(true), 8000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="status" className="type-aux text-text-soft">
        Procurando {noun}s duplicadas…{demorou ? " Está demorando mais que o normal." : ""}
      </p>
      {demorou ? (
        <Button variant="secondary" onClick={onRetry}>
          Tentar de novo
        </Button>
      ) : null}
      <SkeletonStack />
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
  onRetry,
}: {
  onRetry: () => void;
  loading: boolean;
  loadError: string | null;
  candidates: DedupCandidateDto[];
  noun: string;
  onCompare: (candidate: DedupCandidateDto) => void;
}) {
  if (loading) return <Procurando noun={noun} onRetry={onRetry} />;
  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <InlineError message={loadError} className="type-aux" />
        <Button variant="secondary" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  if (candidates.length === 0) {
    return (
      <EmptyState
        title={`Nenhuma ${noun} duplicada encontrada`}
        description="A conferência automática (CNPJ ou e-mail igual, ou nome muito parecido) não encontrou duplicados agora."
      />
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {candidates.map((candidate) => (
        <div
          key={`${candidate.a.id}:${candidate.b.id}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3.5 py-3"
        >
          <div className="flex flex-col gap-0.5">
            <span className="type-body text-text">
              <strong>{displayName(candidate.a)}</strong> ↔{" "}
              <strong>{displayName(candidate.b)}</strong>
            </span>
            <span className="flex items-center gap-1.5 type-aux text-text-muted">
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
            className="px-2.5 py-1 type-button-sm"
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
  pessoas,
  previewLoading,
  previewError,
  preview,
  willChangeFields,
  actionError,
  merging,
  onCancel,
  onConfirm,
}: {
  pessoas: ReadonlyMap<string, string>;
  previewLoading: boolean;
  previewError: string | null;
  preview: MergePreviewDto | null;
  willChangeFields: MergePreviewDto["fieldChanges"];
  actionError: string | null;
  merging: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (previewLoading) return <SkeletonStack />;
  if (previewError) return <InlineError message={previewError} className="type-aux" />;
  if (!preview) return null;
  const somem = preview.fieldChanges.filter((c) => {
    if (c.willChange || HIDDEN_FIELDS.has(c.field)) return false;
    const perdido = valorDoCampo(c.field, c.loserValue, pessoas);
    return perdido !== "—" && perdido !== valorDoCampo(c.field, c.winnerValue, pessoas);
  });
  return (
    <div className="flex flex-col gap-2.5">
      <p className="rounded-lg border border-border bg-mist px-3 py-2 type-aux text-text-soft">
        {preview.rule}
      </p>

      <div>
        <h3 className="mb-1 type-eyebrow text-text-muted">O que passa para o registro que fica</h3>
        {willChangeFields.length === 0 ? (
          <p className="type-aux text-text-soft">
            Nada — o registro que fica já tem tudo preenchido.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {willChangeFields.map((change) => (
              <li key={change.field} className="type-aux text-text">
                <strong>{nomeDoCampo(change.field)}</strong>:{" "}
                {valorDoCampo(change.field, change.loserValue, pessoas)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 type-eyebrow text-text-muted">
          Vínculos que passam para o registro que fica
        </h3>
        {preview.refCounts.length === 0 ? (
          <p className="type-aux text-text-soft">
            Nenhum — o registro que some não tem vínculo hoje.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {preview.refCounts.map((ref) => (
              <li key={`${ref.table}.${ref.column}`} className="type-aux text-text">
                <strong>{ref.count}</strong> em {NOME_DO_VINCULO[ref.table] ?? "outros registros"}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 type-eyebrow text-text-muted">O que some</h3>
        {somem.length === 0 ? (
          <p className="type-aux text-text-soft">
            Só o segundo cadastro. Nenhum valor diferente se perde.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {somem.map((change) => (
              <li key={change.field} className="type-aux text-text">
                <strong>{nomeDoCampo(change.field)}</strong>: some "
                {valorDoCampo(change.field, change.loserValue, pessoas)}", fica "
                {valorDoCampo(change.field, change.winnerValue, pessoas)}"
              </li>
            ))}
          </ul>
        )}
      </div>

      {actionError ? <InlineError message={actionError} /> : null}

      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-surface py-2">
        <Button variant="secondary" onClick={onCancel} disabled={merging}>
          Cancelar
        </Button>
        <Button onClick={onConfirm} disabled={merging}>
          {merging ? "Mesclando…" : "Confirmar mesclagem"}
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
  const { pedir, dialogo } = useConfirmacao();
  const confirmarDesfazer = (some: string, fica: string, acao: () => Promise<void>) =>
    pedir({
      titulo: "Desfazer a mesclagem",
      texto: `"${some}" é recriado e os vínculos que passaram para "${fica}" voltam para ele. O que foi copiado para "${fica}" continua lá.`,
      rotulo: "Desfazer mesclagem",
      acao,
    });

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
  // Nomes para a coluna "Responsável"; sem eles, a comparação diz só "Preenchido".
  const usuarios = useAsyncData(() => listUsers({ includeInactive: true }).catch(() => []), []);
  const pessoas = new Map((usuarios.data ?? []).map((u) => [u.id, u.name]));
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
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível desfazer a mesclagem.",
      );
    } finally {
      setUndoing(false);
    }
  }

  const willChangeFields = preview?.fieldChanges.filter((c) => c.willChange) ?? [];
  // Relida depois de mesclar e de desfazer: o "Desfazer" continua aqui ao voltar à tela.
  const recentes = useAsyncData(listRecentMerges, [entityTable, lastMerge?.mergeId, undoDone]);
  const desfaziveis = (recentes.data ?? []).filter(
    (m) => m.entityTable === entityTable && m.mergeId !== lastMerge?.mergeId,
  );

  async function desfazerRecente(mergeId: string) {
    setUndoing(true);
    setActionError(null);
    try {
      await undoEntityMerge(mergeId);
      recentes.refetch();
      candidatesQuery.refetch();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível desfazer.");
    } finally {
      setUndoing(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {lastMerge ? (
        <MergeBanner
          lastMerge={lastMerge}
          undoDone={undoDone}
          undoing={undoing}
          onUndo={() => confirmarDesfazer(lastMerge.loserTitle, lastMerge.winnerTitle, handleUndo)}
        />
      ) : null}

      {actionError ? (
        <InlineError message={actionError} variant="banner" className="type-aux" />
      ) : null}

      <CandidateList
        loading={loading}
        loadError={loadError}
        candidates={candidates}
        noun={noun}
        onCompare={openCompare}
        onRetry={candidatesQuery.refetch}
      />

      {desfaziveis.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="type-eyebrow text-text-muted">Mesclagens recentes</h3>
          {desfaziveis.map((m) => (
            <div
              key={m.mergeId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5"
            >
              <p className="min-w-0 break-words type-aux text-text">
                <strong>{m.perdedora}</strong> foi mesclada em <strong>{m.vencedora}</strong> ·{" "}
                {formatEventTimestamp(m.em)}
              </p>
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                disabled={undoing}
                onClick={() =>
                  confirmarDesfazer(m.perdedora, m.vencedora, () => desfazerRecente(m.mergeId))
                }
              >
                Desfazer
              </Button>
            </div>
          ))}
        </section>
      ) : null}

      <Dialog
        open={compareCandidate !== null}
        onOpenChange={(next) => {
          if (!next) closeCompare();
        }}
        title="Comparar e mesclar"
        tamanho="longo"
        description="A mesclagem só acontece depois que você confere a prévia. Ela pode ser desfeita depois, em Mesclagens recentes."
      >
        {winner && loser ? (
          <div className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <CompareCard
                pessoas={pessoas}
                title="Este fica"
                record={winner}
                isWinner
                onChoose={undefined}
              />
              <CompareCard
                pessoas={pessoas}
                title="Este some (dá para desfazer)"
                record={loser}
                isWinner={false}
                onChoose={() => setSwapped((s) => !s)}
              />
            </div>

            <ComparePreview
              pessoas={pessoas}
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
      {dialogo}
    </div>
  );
}

function CompareCard({
  pessoas,
  title,
  record,
  isWinner,
  onChoose,
}: {
  pessoas: ReadonlyMap<string, string>;
  title: string;
  record: Record<string, unknown>;
  isWinner: boolean;
  onChoose: (() => void) | undefined;
}) {
  return (
    <div
      className={
        "flex flex-col gap-1.5 rounded-lg border p-3 " +
        (isWinner ? "border-accent bg-mist" : "border-border bg-surface")
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="type-card-title text-text">{title}</span>
        {onChoose ? (
          <Button variant="ghost" className="h-6 px-2 type-aux" onClick={onChoose}>
            Ficar com este
          </Button>
        ) : null}
      </div>
      <span className="type-card-title text-text">{displayName(record)}</span>
      <dl className="flex flex-col gap-0.5">
        {recordEntries(record).map(([key, value]) => (
          <div key={key} className="flex justify-between gap-2 type-aux">
            <dt className="text-text-muted">{nomeDoCampo(key)}</dt>
            <dd className="truncate text-right text-text-soft">
              {valorDoCampo(key, value, pessoas)}
            </dd>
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
      description="Candidatos a registro duplicado, com prévia obrigatória e mesclagem que se pode desfazer."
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
