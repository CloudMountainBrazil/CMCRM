import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { ConfirmarDialog } from "../../shared/ConfirmarDialog.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { InlineError } from "../../shared/InlineError.js";
import { RestrictedMarkdown } from "../../shared/RestrictedMarkdown.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import {
  Badge,
  Button,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  MetricBarChart,
  MetricLineChart,
  PipelineFunnelChart,
  Select,
  SkeletonStack,
  Textarea,
} from "../reports/ui.js";
import {
  type AiReportBlock,
  type AnalysisScheduleDto,
  type AnalysisSuggestionDto,
  type AnalysisThreadDto,
  type GalleryAnalysisDto,
  askAnalysis,
  consolidateAnalysisTurn,
  createAnalysisSchedule,
  deleteAnalysisThread,
  deleteAnalysisSchedule,
  deleteSavedAiAnalysis,
  getAnalysisThread,
  getSavedAiAnalysis,
  listAnalysisGallery,
  listAnalysisSchedules,
  listAnalysisSuggestions,
  listAnalysisThreads,
  listSavedAiAnalyses,
  saveAiAnalysis,
  toggleAnalysisSchedule,
  type SavedAiAnalysisDto,
} from "../../api/ai-analysis.js";
import { ApiError } from "../../api/client.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const POLL_INTERVAL_MS = 2000;

/**
 * **Análise de IA redesenhada** (doc 14 §2 Fase 6, escopo 3; D24).
 *
 * A tela anterior era uma folha em branco: um `Textarea` e um botão "Analisar". Quem abria não
 * sabia o que pedir, e o que voltava não tinha continuidade — cada pergunta era uma execução
 * solta.
 *
 * O redesenho responde às três coisas que faltavam:
 * 1. **O resultado é o protagonista** (coluna principal); galeria, sugestões, conversas e
 *    agendamentos ficam na lateral; o campo de pedido fica ancorado embaixo do resultado, que
 *    é onde o refinamento acontece.
 * 2. **Ninguém começa do zero**: galeria de análises prontas (catálogo do backend, cada uma com
 *    ferramenta real por trás) e sugestões vindas do DADO — variação detectada no Postgres, sem
 *    LLM; o modelo só entra quando o usuário clica.
 * 3. **A conversa continua**: cada pedido novo dentro de uma conversa refina o anterior,
 *    reusando o mecanismo de histórico do copiloto.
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
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3.5"
    >
      <h4 className="type-card-title text-text">{block.title ?? "Bloco"}</h4>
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
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[360px] font-sans text-xs">
            <thead>
              <tr className="border-b border-border bg-neutral-100">
                {columns.map((col, colIndex) => (
                  <th
                    key={`${col}-${colIndex}`}
                    className="px-3 py-2 text-left type-th text-text-muted"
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
      {title ? <h3 className="type-card-title text-text">{title}</h3> : null}
      <div className="font-sans text-xs text-text-soft">
        <RestrictedMarkdown text={summary ?? "(sem resumo)"} />
      </div>
      {safeBlocks.length > 0 ? (
        <div className="flex flex-col gap-3">
          {safeBlocks.map((block, index) => renderBlock(block, index))}
        </div>
      ) : (
        <p className="font-sans type-aux text-text-muted">
          A análise não retornou nenhum gráfico/tabela — só o resumo em texto acima.
        </p>
      )}
    </div>
  );
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc21 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function AiAnalysisPage() {
  const criar = useChaveDeCriacao();
  // CRM-AUD2: pedir/refinar análise, salvar, agendar e remover exigem `business.write`.
  const podeEscrever = usePodeEscrever();
  const [gallery, setGallery] = useState<GalleryAnalysisDto[]>([]);
  const [suggestions, setSuggestions] = useState<AnalysisSuggestionDto[]>([]);
  const [threads, setThreads] = useState<
    Array<{ id: string; title: string | null; updatedAt: string }>
  >([]);
  const [saved, setSaved] = useState<SavedAiAnalysisDto[]>([]);
  const [schedules, setSchedules] = useState<AnalysisScheduleDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [thread, setThread] = useState<AnalysisThreadDto | null>(null);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const custo = useCustoDeIa(podeEscrever ? "agente:analise-ia" : null);
  const [conversaParaExcluir, setConversaParaExcluir] = useState<string | null>(null);
  const [openedSaved, setOpenedSaved] = useState<SavedAiAnalysisDto | null>(null);
  const [saveName, setSaveName] = useState("");
  const [scheduleName, setScheduleName] = useState("");
  const [scheduleCadence, setScheduleCadence] = useState("semanal");
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshSidebar = useCallback(async () => {
    const [galleryData, suggestionData, threadData, savedData, scheduleData] = await Promise.all([
      listAnalysisGallery(),
      listAnalysisSuggestions(),
      listAnalysisThreads(),
      listSavedAiAnalyses(),
      listAnalysisSchedules(),
    ]);
    setGallery(galleryData);
    setSuggestions(suggestionData);
    setThreads(threadData);
    setSaved(savedData);
    setSchedules(scheduleData);
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` —
   * `refreshSidebar` não é um "buscar ao montar" isolado: `pollTurn` (abaixo) também chama
   * e AGUARDA (`await refreshSidebar()`) fora de qualquer efeito, depois de um turno de
   * análise terminar. `useAsyncData.refetch()` não é aguardável (dispara e não retorna
   * promise), então não serve como substituto de uma função que precisa ser chamada e
   * esperada de múltiplos pontos.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `refreshSidebar` é reaproveitada (aguardada) fora deste efeito também.
    refreshSidebar()
      .catch((err) => setError(mensagemDeCarregamento(err, "a Análise de IA")))
      .finally(() => setLoading(false));
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [refreshSidebar]);

  function pollTurn(threadId: string, runId: string) {
    consolidateAnalysisTurn(threadId, runId)
      .then(async (result) => {
        if (result.status === "em_execucao") {
          pollTimer.current = setTimeout(() => pollTurn(threadId, runId), POLL_INTERVAL_MS);
          return;
        }
        const updated = await getAnalysisThread(threadId);
        setThread(updated);
        setRunning(false);
        await refreshSidebar().catch(() => undefined);
      })
      .catch((err) => {
        setRunning(false);
        setError(err instanceof ApiError ? err.message : "Não foi possível acompanhar a análise.");
      });
  }

  async function submit(text: string, options: { threadId?: string; title?: string } = {}) {
    // Atalhos da galeria também passam por aqui: sem custo máximo, nada é pedido.
    if (custo.bloqueado) {
      setError(custo.aviso?.mensagem ?? null);
      return;
    }
    if (text.trim().length < 3) {
      setError("Descreva o que você quer analisar.");
      return;
    }
    setError(null);
    setNotice(null);
    setRunning(true);
    setOpenedSaved(null);
    try {
      const { threadId, runId } = await askAnalysis({
        prompt: text.trim(),
        threadId: options.threadId,
        title: options.title,
      });
      const current = await getAnalysisThread(threadId);
      setThread(current);
      setPrompt("");
      pollTurn(threadId, runId);
    } catch (err) {
      setRunning(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível disparar a análise.");
    }
  }

  async function openThread(threadId: string) {
    setOpenedSaved(null);
    try {
      setThread(await getAnalysisThread(threadId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível abrir a conversa.");
    }
  }

  const lastAssistantTurn =
    thread?.turns.filter((turn) => turn.role === "assistant").at(-1) ?? null;

  async function handleSave() {
    if (!lastAssistantTurn?.aiRunId || saveName.trim().length < 3) return;
    try {
      const runId = lastAssistantTurn.aiRunId;
      await criar((chave) => saveAiAnalysis(runId, saveName.trim(), chave));
      setSaveName("");
      setNotice("Análise salva.");
      await refreshSidebar();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a análise.");
    }
  }

  async function handleSchedule() {
    const lastUserTurn = thread?.turns.filter((turn) => turn.role === "user").at(-1);
    if (!lastUserTurn || scheduleName.trim().length < 3) return;
    try {
      await criar((chave) =>
        createAnalysisSchedule(
          {
            name: scheduleName.trim(),
            prompt: lastUserTurn.content,
            cadence: scheduleCadence,
          },
          chave,
        ),
      );
      setScheduleName("");
      setNotice("Análise agendada. Ela respeita o orçamento de IA da organização.");
      await refreshSidebar();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível agendar a análise.");
    }
  }

  usePageChrome({
    subtitle:
      "Peça uma análise em português. A IA consulta os dados da organização e decide quantos gráficos a resposta precisa — e você pode refinar o resultado conversando com ela.",
    // Altura da janela menos cabeçalho e rodapé: o campo de pedido fica sempre à vista.
    fills: true,
  });

  if (loading) return <SkeletonStack />;

  return (
    <div
      data-testid="ai-analysis-page"
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 lg:overflow-hidden lg:px-6"
    >
      {error ? <InlineError message={error} variant="banner" className="type-aux" /> : null}
      {notice ? (
        <p className="rounded-lg border border-border bg-page-bg px-4 py-2.5 font-sans type-aux text-text-soft">
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* ───────────────────────── resultado: o protagonista ──────────────────────────── */}
        <div className="flex flex-col gap-3 lg:min-h-0">
          {/*
           * O resultado rola dentro de si, e não empurrando a página: o campo de pedido
           * embaixo dele só é "ancorado" — como o desenho da tela sempre disse que era — se
           * continuar visível quando a resposta é longa. Antes desta fase uma análise com
           * gráfico e tabela empurrava o campo para centenas de pixels abaixo da dobra, e
           * refinar exigia rolar de volta.
           */}
          <div
            data-testid="ai-analysis-result"
            className="flex flex-col gap-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1"
          >
            {openedSaved ? (
              <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="type-card-title text-text">{openedSaved.name}</h2>
                  {podeEscrever ? (
                    <Button
                      variant="secondary"
                      onClick={() => submit(openedSaved.prompt, { title: openedSaved.name })}
                    >
                      Rodar de novo
                    </Button>
                  ) : null}
                </div>
                <p className="font-sans type-aux text-text-muted">Pedido: {openedSaved.prompt}</p>
                <ResultView summary={openedSaved.summary} blocks={openedSaved.blocks} />
              </section>
            ) : thread ? (
              <section className="flex flex-col gap-3">
                {thread.turns.map((turn) =>
                  turn.role === "user" ? (
                    <div
                      key={turn.id}
                      className="self-end rounded-lg border border-border bg-page-bg px-3.5 py-2.5 font-sans text-xs text-text lg:max-w-[80%]"
                    >
                      {turn.content}
                    </div>
                  ) : (
                    <div
                      key={turn.id}
                      className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-4"
                    >
                      <ResultView
                        title={turn.output?.title}
                        summary={textoDaIA(turn.output?.summary ?? turn.content)}
                        blocks={turn.output?.blocks}
                      />
                    </div>
                  ),
                )}
                {running ? (
                  <div className="rounded-lg border border-border bg-surface px-4 py-4">
                    <SkeletonStack />
                  </div>
                ) : null}
              </section>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <EmptyState
                  title="Nenhuma análise aberta"
                  description="Escolha uma análise pronta da galeria, siga uma sugestão do seu dado, ou escreva o que você quer entender."
                />
              </div>
            )}

            {podeEscrever && lastAssistantTurn?.aiRunId && !running ? (
              <div className="flex flex-col gap-3 border-t border-border pt-3">
                <div className="flex flex-wrap items-end gap-2">
                  <Field htmlFor="save-name" label="Salvar esta análise como">
                    <Input
                      id="save-name"
                      value={saveName}
                      onChange={(event) => setSaveName(event.target.value)}
                      placeholder="Ex.: Taxa de vitória trimestral"
                    />
                  </Field>
                  <Button
                    variant="secondary"
                    onClick={handleSave}
                    disabled={saveName.trim().length < 3}
                  >
                    Salvar
                  </Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Field htmlFor="schedule-name" label="Agendar este pedido como">
                    <Input
                      id="schedule-name"
                      value={scheduleName}
                      onChange={(event) => setScheduleName(event.target.value)}
                      placeholder="Ex.: Higiene do funil toda segunda"
                    />
                  </Field>
                  <Field htmlFor="schedule-cadence" label="Frequência">
                    <Select
                      id="schedule-cadence"
                      value={scheduleCadence}
                      onValueChange={setScheduleCadence}
                      options={[
                        { value: "diaria", label: "Diária" },
                        { value: "semanal", label: "Semanal" },
                        { value: "mensal", label: "Mensal" },
                      ]}
                    />
                  </Field>
                  <Button
                    variant="secondary"
                    onClick={handleSchedule}
                    disabled={scheduleName.trim().length < 3 || custo.bloqueado}
                  >
                    Agendar
                  </Button>
                </div>
                <AvisoDeCustoDeIa custo={custo}>Vale para cada execução agendada.</AvisoDeCustoDeIa>
              </div>
            ) : null}
          </div>

          {/* ───────────────── campo ancorado: é onde o refinamento acontece ─────────────── */}
          {podeEscrever ? (
            <section
              data-testid="ai-analysis-composer"
              className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-4"
            >
              <Field
                className="max-w-none"
                htmlFor="analysis-prompt"
                label={thread ? "Refinar esta análise" : "O que você quer analisar?"}
              >
                <Textarea
                  id="analysis-prompt"
                  className="min-h-24"
                  rows={4}
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder={
                    thread
                      ? "Ex.: agora só do último trimestre, separando por vendedor"
                      : "Ex.: compare a taxa de ganho deste ano com o do ano passado, por trimestre"
                  }
                />
              </Field>
              <AvisoDeCustoDeIa custo={custo} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => submit(prompt, { threadId: thread?.id })}
                  disabled={running || custo.bloqueado}
                >
                  {running ? "Analisando…" : thread ? "Refinar" : "Analisar"}
                </Button>
                {thread ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setThread(null);
                      setPrompt("");
                    }}
                  >
                    Nova análise
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        {/* ───────────────────────── lateral: por onde começar ──────────────────────────── */}
        <aside
          data-testid="ai-analysis-aside"
          className="flex flex-col gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1"
        >
          {podeEscrever ? (
            <SideCard
              title="Sugestões do seu dado"
              hint="Variação detectada nos seus dados, sem IA."
            >
              {suggestions.length === 0 ? (
                <p className="font-sans type-aux text-text-muted">
                  Nenhuma variação relevante entre este mês e o anterior.
                </p>
              ) : (
                <ul
                  data-testid="ai-analysis-suggestions"
                  className="flex max-h-44 flex-col gap-2 overflow-y-auto pr-0.5 lg:max-h-64"
                >
                  {suggestions.map((suggestion) => (
                    <li key={suggestion.key}>
                      <button
                        type="button"
                        onClick={() => submit(suggestion.prompt, { title: suggestion.title })}
                        className="flex w-full flex-col gap-1 rounded-lg border border-border bg-page-bg px-3 py-2 text-left transition-colors hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <span className="flex items-center gap-2">
                          <Badge variant={suggestion.good ? "success" : "danger"}>
                            {suggestion.direction === "alta" ? "↑" : "↓"}{" "}
                            {suggestion.changePct === null
                              ? "novo"
                              : `${Math.abs(suggestion.changePct)}%`}
                          </Badge>
                          <span className="font-sans text-xs font-medium text-text">
                            {suggestion.title}
                          </span>
                        </span>
                        <span className="font-sans type-aux text-text-muted">
                          {suggestion.detail}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SideCard>
          ) : null}

          {podeEscrever ? (
            <SideCard title="Análises prontas">
              <ul
                data-testid="ai-analysis-gallery"
                className="flex max-h-52 flex-col gap-1.5 overflow-y-auto pr-0.5 lg:max-h-72"
              >
                {gallery.map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={() => submit(item.prompt, { title: item.title })}
                      className="flex w-full flex-col rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-page-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <span className="font-sans text-xs font-medium text-text">{item.title}</span>
                      <span className="font-sans type-aux text-text-muted">{item.description}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </SideCard>
          ) : null}

          <SideCard title="Suas conversas">
            {threads.length === 0 ? (
              <p className="font-sans type-aux text-text-muted">Nenhuma conversa ainda.</p>
            ) : (
              <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-0.5 lg:max-h-44">
                {threads.slice(0, 8).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openThread(item.id)}
                      className="w-full truncate rounded-lg px-2 py-1.5 text-left font-sans text-xs text-text transition-colors hover:bg-page-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {item.title ?? "Sem título"}
                    </button>
                    {podeEscrever ? (
                      <button
                        type="button"
                        aria-label={`Excluir a conversa ${item.title ?? "sem título"}`}
                        onClick={() => setConversaParaExcluir(item.id)}
                        className="flex-shrink-0 rounded-lg px-1.5 py-1 type-aux text-text-muted hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        Excluir
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SideCard>

          <SideCard title="Análises salvas">
            {saved.length === 0 ? (
              <p className="font-sans type-aux text-text-muted">Nenhuma análise salva.</p>
            ) : (
              <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-0.5 lg:max-h-44">
                {saved.slice(0, 8).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setThread(null);
                        setOpenedSaved(await getSavedAiAnalysis(item.id));
                      }}
                      className="flex-1 truncate rounded-lg px-2 py-1.5 text-left font-sans type-aux text-text transition-colors hover:bg-page-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {item.name}
                    </button>
                    {podeEscrever ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSavedAiAnalysis(item.id).catch(() => undefined);
                          await refreshSidebar();
                        }}
                        className="font-sans type-aux text-text-muted underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        remover
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SideCard>

          <SideCard title="Agendadas" hint="Pulam automaticamente se o orçamento de IA estourar.">
            {schedules.length === 0 ? (
              <p className="font-sans type-aux text-text-muted">Nenhuma análise agendada.</p>
            ) : (
              <ul className="flex max-h-40 flex-col gap-2 overflow-y-auto pr-0.5 lg:max-h-52">
                {schedules.map((schedule) => (
                  <li
                    key={schedule.id}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-page-bg px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-sans text-xs font-medium text-text">
                        {schedule.name}
                      </span>
                      <Badge variant={schedule.enabled ? "success" : "inactive"}>
                        {schedule.cadence}
                      </Badge>
                    </div>
                    <span className="font-sans type-aux text-text-muted">
                      Próxima: {new Date(schedule.nextRunAt).toLocaleDateString("pt-BR")}
                      {schedule.lastRunStatus
                        ? ` · última: ${SCHEDULE_STATUS[schedule.lastRunStatus] ?? schedule.lastRunStatus}`
                        : ""}
                    </span>
                    {podeEscrever ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await toggleAnalysisSchedule(schedule.id, !schedule.enabled).catch(
                              () => undefined,
                            );
                            await refreshSidebar();
                          }}
                          className="font-sans type-aux text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          {schedule.enabled ? "desativar" : "ativar"}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteAnalysisSchedule(schedule.id).catch(() => undefined);
                            await refreshSidebar();
                          }}
                          className="font-sans type-aux text-text-muted underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          remover
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SideCard>
        </aside>
      </div>
      {conversaParaExcluir ? (
        <ConfirmarDialog
          titulo="Excluir conversa"
          texto="A conversa e as respostas dela saem da sua lista. Análises já salvas continuam."
          rotulo="Excluir"
          onFechar={() => setConversaParaExcluir(null)}
          onConfirmar={async () => {
            await deleteAnalysisThread(conversaParaExcluir);
            if (thread?.id === conversaParaExcluir) setThread(null);
            await refreshSidebar();
          }}
        />
      ) : null}
    </div>
  );
}

const SCHEDULE_STATUS: Record<string, string> = {
  disparado: "disparada",
  pulado_orcamento: "pulada (orçamento de IA estourado)",
  pulado_ia_desligada: "pulada (IA desligada)",
  pulado_sem_permissao: "desligada (sem acesso aos números da organização)",
};

function SideCard({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-3.5">
      <div className="flex flex-col gap-0.5">
        <h2 className="type-sub-title text-text-muted">{title}</h2>
        {hint ? <p className="font-sans type-aux text-text-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}
