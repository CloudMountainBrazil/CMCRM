import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { SituacaoDoLeadDialog } from "./SituacaoDoLeadDialog.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { getAiRun, runAgent, type AiRunDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import {
  getLead,
  getLeadScoreExplanation,
  updateLead,
  type ConvertLeadResult,
  type LeadDto,
  type LeadScoreSeverity,
  type LeadStatus,
} from "../../api/leads.js";
import { ConvertLeadDialog } from "./ConvertLeadDialog.js";
import { LicitacaoDoLeadSecao } from "../licitacoes/DoLead.js";
import { LEAD_ORIGIN_LABEL } from "./CreateLeadDialog.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  ArchiveConfirmDialog,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { CustomFieldsDetailSection } from "../../shared/CustomFieldsSection.js";
import { SCORE_FAIXA_LABEL } from "./scoreFaixa.js";

/** Variante do selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import (Fase 3). */
type BadgeTone = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeTone, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Fase 4 K-E2 — mesmo mapeamento de tom já usado na coluna "Pontuação" de `LeadsPage.tsx`. */
const SCORE_SEVERITY_VARIANT: Record<LeadScoreSeverity, BadgeTone> = {
  quente: "success",
  neutro: "inactive",
  frio: "danger",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`}
      />
      {children}
    </span>
  );
}

const STATUS_VARIANT: Record<LeadStatus, BadgeTone> = {
  novo: "warning",
  "em-qualificacao": "warning",
  qualificado: "success",
  convertido: "success",
  descartado: "inactive",
};
const STATUS_LABEL: Record<LeadStatus, string> = {
  novo: "Novo",
  "em-qualificacao": "Em qualificação",
  qualificado: "Qualificado",
  convertido: "Convertido",
  descartado: "Descartado",
};

/**
 * Lead — detalhe real (Fase 3, doc 10 §3, módulo `leads`) — evolução da tela do protótipo,
 * que era fixa a um único lead do dataset mock. Aqui: dado real via `GET /leads/:id`, e um
 * botão "Converter em oportunidade" real (`ConvertLeadDialog`) para leads ainda não
 * convertidos. O fluxo completo do Roteiro C (associação a partir da fila de Comunicações,
 * correspondências ambíguas resolvidas ali) continua fora de escopo — só existe na Fase 5
 * (módulo `communications`) — esta tela mostra as correspondências ambíguas reais que já
 * vierem do backend (`ambiguousMatches`), mas não tenta resolvê-las aqui.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote compartilhado — mesma técnica já aplicada a `OpportunitiesPage.tsx` (tela-modelo).
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc25 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function LeadDetailPage() {
  const params = useParams({ strict: false }) as { leadId?: string };
  const navigate = useNavigate();
  const leadId = params.leadId;

  const [aiRun, setAiRun] = useState<AiRunDto | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  /**
   * Fase 4, keytask K-E2 — bloco "Por que esta pontuação?", DISTINTO do "Analisar com IA"
   * acima (`aiRun`/`aiRunning`/`aiError`): aquele é o laço de ferramentas do agente
   * `qualidade-crm` (`runAgent`); este é uma chamada de prompt único, sob demanda e cacheada
   * no backend (`ai_runs`), nunca a mesma via de faturamento do CMSaaS.
   */
  const [scoreExplanation, setScoreExplanation] = useState<string | null>(null);
  const [scoreExplanationLoading, setScoreExplanationLoading] = useState(false);
  const [scoreExplanationError, setScoreExplanationError] = useState<string | null>(null);
  /**
   * CMCRM-037 (QA F2, 08/11/2026, U-CRMB-15): o par provider+model desta tarefa é curadoria do
   * CMSaaS (fora deste repo — ver `motivoLegivel`/`pair_unresolved` em `ai-gateway`), e o
   * desenho do dono (K-E2, 19/10/2026) proíbe cachear ERRO em `ai_runs` para esta tarefa
   * ("o próximo clique tenta de novo") — por isso não há como o backend saber de antemão, numa
   * visita nova à ficha, se a tarefa está disponível, sem violar aquela decisão. O que dá para
   * corrigir sem tocar nela: depois de UMA tentativa falhar nesta mesma visita, o botão some do
   * caminho de clique repetido (fica desabilitado, com o motivo) até a página recarregar —
   * nunca grava nada no servidor, então a próxima ABERTURA da ficha tenta de novo, exatamente a
   * garantia que o dono pediu.
   */
  const [scoreExplanationUnavailable, setScoreExplanationUnavailable] = useState(false);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` para `useAsyncData` — `lead`
   * continua em `useState` própria (sincronizada do hook durante o render) porque
   * `handleConverted`/o refresh após rodar IA gravam o resultado direto, sem esperar um novo
   * fetch. `notFound` passa a ser derivado (`!loading && lead === null`) — mesmo critério do
   * original (só ficava `true` quando o fetch falhava), com uma diferença de borda:
   * `leadId` ausente (rota nunca deveria montar este componente sem ele) agora resolve para
   * "não encontrado" em vez de skeleton perpétuo.
   */
  const leadQuery = useAsyncData<LeadDto | null>(async () => {
    if (!leadId) return null;
    try {
      return await getLead(leadId);
    } catch (erro) {
      /*
       * Fase 8 do doc 19: `catch { return null }` engolia TODO erro e o traduzia como "não
       * encontrado". Com o backend em 500, a tela dizia que o registro não existe — uma
       * afirmação sobre o dado que quem não conseguiu ler não tem como fazer. 404 é a única
       * resposta que significa "não existe"; o resto significa "não deu para saber".
       */
      if (erro instanceof ApiError && erro.status === 404) return null;
      throw erro;
    }
  }, [leadId]);
  const loading = leadQuery.loading;
  const [lead, setLead] = useState<LeadDto | null>(null);
  const [prevLeadData, setPrevLeadData] = useState(leadQuery.data);
  if (leadQuery.data !== prevLeadData) {
    setPrevLeadData(leadQuery.data);
    setLead(leadQuery.data);
  }
  const notFound = !loading && lead === null;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — selo + desarquivar na ficha aberta por link direto. */
  const archiveAction = useArchiveAction(updateLead);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  const escrita = useEscritaBloqueada();
  // CRM-AUD2: análise por IA e explicação da pontuação (POST) exigem `business.write`.
  const podeEscrever = usePodeEscrever();
  const custoDaAnalise = useCustoDeIa(podeEscrever ? "agente:qualidade-crm" : null);
  const custoDaExplicacao = useCustoDeIa(podeEscrever ? "explicacao" : null);

  function handleConverted(result: ConvertLeadResult) {
    setLead(result);
    if (result.convertedOpportunityId) {
      void navigate({
        to: "/app/opportunities/$opportunityId",
        params: { opportunityId: result.convertedOpportunityId },
      });
    }
  }

  /**
   * Fase 10 (doc 10 §3, critério central da fase): dispara o agente real "Qualidade do CRM"
   * contra ESTE lead real (`mode: 'real'`) — se ele propuser uma ação, ela vai para a fila
   * real de Aprovações (categoria "IA"), nunca aplicada direto por este botão. Polling real
   * em `GET /ai-runs/:id` até a execução (chamada de IA real) terminar.
   */
  async function handleAnalyzeWithAi() {
    if (!leadId) return;
    setAiRunning(true);
    setAiError(null);
    setAiRun(null);
    try {
      const { runId } = await runAgent("qualidade-crm", {
        targetType: "lead",
        targetId: leadId,
        mode: "real",
      });
      let current = await getAiRun(runId);
      setAiRun(current);
      while (current.status === "em_execucao") {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        current = await getAiRun(runId);
        setAiRun(current);
      }
      const refreshed = await getLead(leadId);
      setLead(refreshed);
    } catch (err) {
      setAiError(
        err instanceof ApiError ? err.message : "Não foi possível analisar este lead com IA.",
      );
    } finally {
      setAiRunning(false);
    }
  }

  /**
   * Busca a explicação em texto da pontuação. O backend decide o cache (`ai_runs`) — um
   * segundo clique no mesmo lead não gera uma segunda chamada faturada, só devolve o texto já
   * gravado. Falha (inclusive `pair_unresolved`, estado esperado enquanto a curadoria do
   * CMSaaS não grava um par para esta tarefa nova) vira mensagem legível aqui, nunca stack,
   * nunca explicação inventada.
   */
  async function handleScoreExplanation() {
    if (!leadId) return;
    setScoreExplanationLoading(true);
    setScoreExplanationError(null);
    try {
      const resultado = await getLeadScoreExplanation(leadId);
      setScoreExplanation(resultado.explanation);
    } catch (err) {
      setScoreExplanation(null);
      setScoreExplanationError(
        err instanceof ApiError
          ? err.message
          : "A explicação da pontuação está indisponível agora. Tente novamente mais tarde.",
      );
      // 502 aqui é SEMPRE `BadGatewayException` de `LeadsService.getScoreExplanation` (a IA
      // recusou ou não tem par configurado) — nunca erro de rede do próprio CMCRM, que vira
      // outro status. Nesta visita à ficha, um 502 já visto não some sozinho no próximo clique.
      if (err instanceof ApiError && err.status === 502) setScoreExplanationUnavailable(true);
    } finally {
      setScoreExplanationLoading(false);
    }
  }

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <div className="flex max-w-[420px] flex-col gap-2.5">
          <div className="skeleton-line" style={{ width: "30%" }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
          <div className="skeleton-line" style={{ width: "50%" }} />
        </div>
      </div>
    );
  }

  if (notFound || !lead) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Lead não encontrado</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Este lead não existe ou você não tem acesso a ele.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate({ to: "/app/leads" })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
            >
              Voltar para Leads
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isConverted = lead.status === "convertido" || Boolean(lead.convertedOpportunityId);

  return (
    <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-sans type-aux text-text-muted">
            <button
              type="button"
              className="hover:underline"
              onClick={() => navigate({ to: "/app/leads" })}
            >
              Leads
            </button>{" "}
            / {lead.contactName ?? "Contato não identificado"}
          </p>
          <h2 className="mt-1 flex items-center gap-2 type-page-title text-text">
            {lead.contactName ?? "Contato não identificado"}
            <ArchivedBadge archivedAt={lead.archivedAt} />
          </h2>
          <p className="mt-0.5 font-sans text-xs text-text-soft">
            {lead.channelHandle} · Origem: {LEAD_ORIGIN_LABEL[lead.origin] ?? lead.origin}
            {lead.ownerName ? ` · Responsável: ${lead.ownerName}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lead.aiSuggestionPending ? (
            <button
              type="button"
              className="hover:opacity-80"
              onClick={() => navigate({ to: "/app/approvals" })}
              title="Ver na fila de Aprovações"
            >
              <Badge variant="warning">Sugestão de IA pendente</Badge>
            </button>
          ) : null}
          <Badge variant={STATUS_VARIANT[lead.status]}>{STATUS_LABEL[lead.status]}</Badge>
          {lead.archivedAt && isOrgAdmin ? (
            <button
              type="button"
              onClick={() =>
                archiveAction.request(lead.id, lead.contactName ?? lead.channelHandle, "unarchive")
              }
              disabled={escrita.desabilitado}
              title={escrita.dica}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Desarquivar
            </button>
          ) : null}
          {podeEscrever ? (
            <>
              <button
                type="button"
                id="analyze-with-ai-button"
                disabled={aiRunning || escrita.desabilitado || custoDaAnalise.bloqueado}
                title={escrita.dica}
                onClick={() => void handleAnalyzeWithAi()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {aiRunning ? "Analisando…" : "Analisar com IA"}
              </button>
              <AvisoDeCustoDeIa custo={custoDaAnalise} />
            </>
          ) : null}
          {!isConverted && !lead.archivedAt && podeEscrever ? (
            <>
              {lead.status !== "qualificado" ? (
                <SituacaoDoLeadDialog
                  lead={lead}
                  situacao="qualificado"
                  desabilitado={escrita.desabilitado}
                  dica={escrita.dica}
                  onSalvo={setLead}
                />
              ) : null}
              {lead.status !== "descartado" ? (
                <SituacaoDoLeadDialog
                  lead={lead}
                  situacao="descartado"
                  desabilitado={escrita.desabilitado}
                  dica={escrita.dica}
                  onSalvo={setLead}
                />
              ) : null}
            </>
          ) : null}
          {!isConverted ? <ConvertLeadDialog lead={lead} onConverted={handleConverted} /> : null}
        </div>
      </div>

      {(lead.status === "qualificado" || lead.status === "descartado") && lead.statusReason ? (
        <p className="rounded-lg border border-border bg-surface px-3.5 py-2.5 font-sans type-aux text-text">
          <span className="text-text-muted">
            {lead.status === "descartado" ? "Motivo do descarte: " : "Motivo da qualificação: "}
          </span>
          {lead.statusReason}
        </p>
      ) : null}

      <LicitacaoDoLeadSecao lead={lead} aoMudar={() => void getLead(lead.id).then(setLead)} />

      {aiError ? <InlineError message={aiError} /> : null}
      {aiRun && aiRun.status !== "em_execucao" ? (
        <div
          id="ai-analysis-result"
          className="flex flex-col gap-1.5 rounded-lg border border-accent bg-mist px-3.5 py-3"
        >
          <h4 className="type-eyebrow text-text-muted">Análise de IA (Qualidade do CRM)</h4>
          {aiRun.output?.summary ? (
            <p className="font-sans type-aux text-text">
              {textoDaIA(String(aiRun.output.summary))}
            </p>
          ) : null}
          {aiRun.status === "aguardando_aprovacao" ? (
            <p className="font-sans type-aux text-warning">
              Sugestão enviada para a fila de Aprovações — aguardando decisão de um Gestor
              Comercial/Administrador.
            </p>
          ) : null}
          {aiRun.status === "sem_provedor" ? (
            <p className="font-sans type-aux text-text-muted">
              Nenhum provedor de IA configurado para esta organização.
            </p>
          ) : null}
        </div>
      ) : null}

      {/*
       * Fase 4, keytask K-E2 — bloco próprio, visualmente separado do "Analisar com IA"
       * acima: botões e resultados nunca se misturam, para não sugerir que são a mesma
       * chamada (não são — vias de faturamento diferentes no CMSaaS).
       */}
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h4 className="type-eyebrow text-text-muted">Pontuação</h4>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-text">{lead.score}</span>
            <span className="text-text-muted">·</span>
            <Badge variant={SCORE_SEVERITY_VARIANT[lead.scoreSeverity]}>
              {SCORE_FAIXA_LABEL[lead.scoreSeverity]}
            </Badge>
            <span className="type-aux text-text-muted">(pontuação parcial: só a origem pesa)</span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          {podeEscrever ? (
            <>
              <button
                type="button"
                id="score-explanation-button"
                disabled={
                  scoreExplanationLoading ||
                  scoreExplanationUnavailable ||
                  custoDaExplicacao.bloqueado
                }
                title={
                  scoreExplanationUnavailable
                    ? (scoreExplanationError ?? undefined)
                    : "Chama a IA configurada no CMSaaS desta instalação; a resposta fica cacheada depois da primeira vez"
                }
                onClick={() => void handleScoreExplanation()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {scoreExplanationLoading ? "Explicando…" : "Por que esta pontuação? (usa IA)"}
              </button>
              <AvisoDeCustoDeIa custo={custoDaExplicacao}>
                Só a primeira explicação é cobrada.
              </AvisoDeCustoDeIa>
            </>
          ) : null}
        </div>
        {scoreExplanationError ? (
          <p id="score-explanation-unavailable" className="font-sans type-aux text-text-muted">
            {scoreExplanationError}
          </p>
        ) : null}
        {scoreExplanation ? (
          <p id="score-explanation-text" className="font-sans type-aux text-text">
            {scoreExplanation}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
        <h4 className="type-eyebrow text-text-muted">Mensagem original</h4>
        <p className="font-sans type-aux text-text">{lead.message ?? "Sem mensagem registrada."}</p>
        <p className="font-sans type-aux text-text-muted">
          Recebido em{" "}
          {new Date(lead.createdAt).toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
        <h4 className="type-eyebrow text-text-muted">Campos personalizados</h4>
        <CustomFieldsDetailSection entityType="lead" entityId={lead.id} />
      </div>

      {isConverted ? null : (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
          <h4 className="type-eyebrow text-text-muted">Anexos do lead</h4>
          <p className="font-sans type-aux text-text-muted">
            Na conversão, os arquivos passam para a oportunidade sem novo envio.
          </p>
          <DocumentsPanel leadId={lead.id} />
        </div>
      )}

      {isConverted ? (
        <div className="flex flex-col gap-2 rounded-lg border border-success bg-success-bg px-3.5 py-3">
          <h4 className="type-eyebrow text-success">Convertido</h4>
          <p className="font-sans type-aux text-text">
            Este lead já foi convertido em oportunidade.{" "}
            {lead.convertedOpportunityId ? (
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() =>
                  navigate({
                    to: "/app/opportunities/$opportunityId",
                    params: { opportunityId: lead.convertedOpportunityId as string },
                  })
                }
              >
                Abrir oportunidade
              </button>
            ) : null}
            {lead.convertedCompanyId ? (
              <>
                {" "}
                ·{" "}
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() =>
                    navigate({
                      to: "/app/companies/$companyId",
                      params: { companyId: lead.convertedCompanyId as string },
                    })
                  }
                >
                  Abrir empresa
                </button>
              </>
            ) : null}
          </p>
        </div>
      ) : lead.ambiguousMatches && lead.ambiguousMatches.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-warning bg-warning-bg px-3.5 py-3">
          <h4 className="type-eyebrow text-warning">Possíveis empresas correspondentes</h4>
          <p className="font-sans type-aux text-text">
            {lead.ambiguousMatches.length} correspondência(s) ambígua(s) encontrada(s). A resolução
            automática desta lista faz parte da fila de Comunicações — por enquanto, converta
            manualmente escolhendo a empresa certa abaixo.
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhuma empresa associada ainda</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Este lead ainda não tem uma empresa correspondente identificada. Converta manualmente
            escolhendo a empresa no botão acima.
          </p>
        </div>
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm((updated) => setLead(updated))}
        onClose={archiveAction.close}
      />
    </div>
  );
}
