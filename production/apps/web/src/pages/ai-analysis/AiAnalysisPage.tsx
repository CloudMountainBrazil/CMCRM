import { useEffect, useRef, useState } from "react";
import {
  Button,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  MetricBarChart,
  MetricLineChart,
  PipelineFunnelChart,
  SkeletonStack,
  Textarea,
} from "design-system";
import {
  type AiAnalysisRunDto,
  type AiReportBlock,
  deleteSavedAiAnalysis,
  getAiAnalysisRun,
  getSavedAiAnalysis,
  listSavedAiAnalyses,
  runAiAnalysis,
  saveAiAnalysis,
  type SavedAiAnalysisDto,
} from "../../api/ai-analysis.js";
import { ApiError } from "../../api/client.js";

const POLL_INTERVAL_MS = 2000;

/**
 * `/app/intelligence/ai-analysis` (doc 12 §3 Fase 19, Parte B — "Inteligência - Análise de
 * IA"). SISTEMA SEPARADO do motor de relatórios manual (`ManualReportsPanel.tsx`) — decisão
 * real já tomada na Fase 14 Tema 6, não revisitar sem novo pedido explícito. Prompt livre em
 * linguagem natural dispara o agente `analise-ia` (mesmo pipeline/orçamento de IA real dos
 * outros 8 agentes, `POST /ai-analysis/run`); a tela faz polling até a execução concluir,
 * então renderiza os blocos reais (gráfico/tabela, quantos a IA decidiu que a resposta
 * precisava) com os MESMOS componentes de gráfico do motor manual (`MetricBarChart`/
 * `MetricLineChart`/`DistributionPieChart`/`PipelineFunnelChart`) — reuso deliberado, a
 * separação dos dois sistemas é de onde a definição vem, não de como o gráfico é desenhado.
 */
/**
 * Achado real (Fase 19, revisão pós-implementação): reproduzido de verdade (prompt real "win
 * rate geral... e ciclo médio de vendas" contra dado real) um crash de tela inteira ("Cannot
 * read properties of undefined (reading 'map')") sempre que a saída da IA chega incompleta —
 * seja pelo fallback de limite de passos (`agent-runtime.ts`, já corrigido para incluir
 * `blocks: []`), seja por uma resposta malformada do próprio modelo (achado real no banco:
 * um `output.evidence` com texto repetido/degenerado). O frontend NUNCA pode confiar que a
 * saída de um modelo de IA está 100% bem-formada, mesmo com schema declarado — por isso toda
 * leitura de `block`/`output` aqui é defensiva, nunca presume array/objeto presente.
 */
function renderBlock(block: AiReportBlock, index: number) {
  const columns = Array.isArray(block.table?.columns) ? block.table.columns : [];
  const rows = Array.isArray(block.table?.rows) ? block.table.rows : [];
  return (
    <div
      key={block.title ?? index}
      className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-3.5"
    >
      <h4 className="font-sans text-[13px] font-semibold text-text">{block.title ?? "Bloco"}</h4>
      {block.type === "funil" && Array.isArray(block.slices) && block.slices.length > 0 ? (
        <PipelineFunnelChart stages={block.slices} />
      ) : null}
      {block.type === "pizza" && Array.isArray(block.slices) && block.slices.length > 0 ? (
        <DistributionPieChart slices={block.slices} />
      ) : null}
      {block.type === "barra" ? (
        <MetricBarChart slices={block.slices} series={block.series} />
      ) : null}
      {block.type === "linha" && Array.isArray(block.series) && block.series.length > 0 ? (
        <MetricLineChart series={block.series} />
      ) : null}
      {columns.length > 0 || rows.length > 0 ? (
        <div className="overflow-x-auto rounded-ds border border-border">
          <table className="w-full min-w-[360px] font-sans text-xs">
            <thead>
              <tr className="border-b border-border bg-neutral-100">
                {columns.map((col, colIndex) => (
                  <th
                    key={`${col}-${colIndex}`}
                    className="px-3 py-2 text-left font-semibold text-text-muted"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border last:border-0">
                  {(Array.isArray(row) ? row : []).map((cell, cellIndex) => (
                    <td key={cellIndex} className="px-3 py-2 text-text">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function ResultView({
  title,
  summary,
  blocks,
}: {
  title?: string;
  summary: string | undefined;
  blocks: AiReportBlock[] | undefined;
}) {
  const safeBlocks = Array.isArray(blocks) ? blocks : [];
  return (
    <div className="flex flex-col gap-3">
      {title ? <h3 className="font-sans text-sm font-semibold text-text">{title}</h3> : null}
      <p className="font-sans text-[13px] text-text-soft">{summary ?? "(sem resumo)"}</p>
      {safeBlocks.length > 0 ? (
        <div className="flex flex-col gap-3">
          {safeBlocks.map((block, index) => renderBlock(block, index))}
        </div>
      ) : (
        <p className="font-sans text-[12px] text-text-muted">
          A análise não retornou nenhum gráfico/tabela — só o resumo em texto acima.
        </p>
      )}
    </div>
  );
}

export function AiAnalysisPage() {
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [run, setRun] = useState<AiAnalysisRunDto | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [saved, setSaved] = useState<SavedAiAnalysisDto[]>([]);
  const [savedLoading, setSavedLoading] = useState(true);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [openedSaved, setOpenedSaved] = useState<SavedAiAnalysisDto | null>(null);

  useEffect(() => {
    listSavedAiAnalyses()
      .then(setSaved)
      .catch((err) =>
        setSavedError(
          err instanceof ApiError ? err.message : "Não foi possível carregar as análises salvas.",
        ),
      )
      .finally(() => setSavedLoading(false));
  }, []);

  useEffect(() => {
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, []);

  function pollRun(runId: string) {
    getAiAnalysisRun(runId)
      .then((updated) => {
        setRun(updated);
        if (updated.status === "em_execucao") {
          pollTimer.current = setTimeout(() => pollRun(runId), POLL_INTERVAL_MS);
        }
      })
      .catch((err) =>
        setRunError(
          err instanceof ApiError ? err.message : "Não foi possível acompanhar a análise.",
        ),
      );
  }

  async function handleSubmit() {
    setRunError(null);
    setSaveError(null);
    if (prompt.trim().length < 3) {
      setRunError("descreva o que você quer analisar.");
      return;
    }
    setSubmitting(true);
    setRun(null);
    try {
      const { runId } = await runAiAnalysis(prompt.trim());
      pollRun(runId);
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "Não foi possível disparar a análise.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSave() {
    setSaveError(null);
    if (!run || run.status !== "concluido") return;
    if (!saveName.trim()) {
      setSaveError("dê um nome à análise antes de salvar.");
      return;
    }
    setSaving(true);
    try {
      const savedAnalysis = await saveAiAnalysis(run.id, saveName.trim());
      setSaved((prev) => [savedAnalysis, ...prev]);
      setSaveName("");
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Não foi possível salvar a análise.");
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenSaved(id: string) {
    try {
      const data = await getSavedAiAnalysis(id);
      setOpenedSaved(data);
    } catch (err) {
      setSavedError(err instanceof ApiError ? err.message : "Não foi possível reabrir a análise.");
    }
  }

  async function handleDeleteSaved(id: string) {
    try {
      await deleteSavedAiAnalysis(id);
      setSaved((prev) => prev.filter((s) => s.id !== id));
      if (openedSaved?.id === id) setOpenedSaved(null);
    } catch (err) {
      setSavedError(err instanceof ApiError ? err.message : "Não foi possível remover a análise.");
    }
  }

  const runIsBusy = run?.status === "em_execucao";
  const runFailed = run && ["falha", "orcamento_excedido", "sem_provedor"].includes(run.status);

  return (
    <div className="flex flex-col gap-4 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Inteligência — Análise de IA</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          Peça uma análise em linguagem natural — a IA consulta o dado real da organização e monta
          os gráficos/tabelas que a resposta exigir.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <Field label="O que você quer analisar?" htmlFor="ai-analysis-prompt">
          <Textarea
            id="ai-analysis-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ex.: win rate deste ano vs. ano anterior por trimestre"
            rows={3}
          />
        </Field>
        {runError ? <p className="font-sans text-[12px] text-danger">{runError}</p> : null}
        <div>
          <Button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={submitting || runIsBusy}
          >
            {submitting || runIsBusy ? "Analisando…" : "Analisar"}
          </Button>
        </div>

        {runIsBusy ? <SkeletonStack widths={["100%", "80%"]} /> : null}
        {runFailed ? (
          <p className="font-sans text-[12px] text-danger">
            {run.errorMessage ?? `análise não concluída (status: ${run.status})`}
          </p>
        ) : null}
        {run?.status === "concluido" && run.output ? (
          <div className="flex flex-col gap-3">
            <ResultView
              title={run.output.title}
              summary={run.output.summary}
              blocks={run.output.blocks}
            />
            <div className="flex items-end gap-2">
              <Field label="Nome para salvar" htmlFor="ai-analysis-save-name" className="flex-1">
                <Input
                  id="ai-analysis-save-name"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="Ex.: Win rate comparativo 2026x2025"
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? "Salvando…" : "Salvar análise"}
              </Button>
            </div>
            {saveError ? <p className="font-sans text-[12px] text-danger">{saveError}</p> : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="font-sans text-sm font-semibold text-text">Análises salvas</h3>
        {savedLoading ? (
          <SkeletonStack widths={["40%", "60%"]} />
        ) : savedError ? (
          <p className="font-sans text-xs text-danger">{savedError}</p>
        ) : saved.length === 0 ? (
          <EmptyState
            title="Nenhuma análise salva ainda"
            description="Faça um pedido acima e clique em “Salvar análise” para reabri-la aqui depois."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {saved.map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-sans text-[13px] font-medium text-text">{item.name}</p>
                    <p className="font-sans text-[11px] text-text-muted">
                      “{item.prompt}”
                      {item.createdByName ? ` · criado por ${item.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleOpenSaved(item.id)}
                    >
                      Abrir
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleDeleteSaved(item.id)}
                    >
                      Remover
                    </Button>
                  </div>
                </div>
                {openedSaved?.id === item.id ? (
                  <ResultView summary={openedSaved.summary} blocks={openedSaved.blocks} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
