import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "design-system";
import { getAiRun, runAgent, type AiRunDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { getLead, type ConvertLeadResult, type LeadDto, type LeadStatus } from "../../api/leads.js";
import { ConvertLeadDialog } from "./ConvertLeadDialog.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

const STATUS_VARIANT: Record<LeadStatus, BadgeVariant> = {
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

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !lead) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <EmptyState
          title="Lead não encontrado"
          description="Este lead não existe ou você não tem acesso a ele."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/leads" })}>
              Voltar para Leads
            </Button>
          }
        />
      </div>
    );
  }

  const isConverted = lead.status === "convertido" || Boolean(lead.convertedOpportunityId);

  return (
    <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-xs text-text-muted">
            <button
              type="button"
              className="hover:underline"
              onClick={() => navigate({ to: "/app/leads" })}
            >
              Leads
            </button>{" "}
            / {lead.contactName ?? "Contato não identificado"}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-text">
            {lead.contactName ?? "Contato não identificado"}
          </h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {lead.channelHandle} · Origem: {lead.origin}
            {lead.ownerName ? ` · Responsável: ${lead.ownerName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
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
          <Button
            id="analyze-with-ai-button"
            variant="secondary"
            disabled={aiRunning}
            onClick={() => void handleAnalyzeWithAi()}
          >
            {aiRunning ? "Analisando…" : "Analisar com IA"}
          </Button>
          {!isConverted ? <ConvertLeadDialog lead={lead} onConverted={handleConverted} /> : null}
        </div>
      </div>

      {aiError ? <InlineError message={aiError} /> : null}
      {aiRun && aiRun.status !== "em_execucao" ? (
        <div
          id="ai-analysis-result"
          className="flex flex-col gap-1.5 rounded-ds border border-accent bg-mist px-3.5 py-3"
        >
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Análise real de IA (Qualidade do CRM)
          </h4>
          {aiRun.output?.summary ? (
            <p className="font-sans text-xs text-text">{String(aiRun.output.summary)}</p>
          ) : null}
          {aiRun.status === "aguardando_aprovacao" ? (
            <p className="font-sans text-[11px] text-warning">
              Sugestão enviada para a fila real de Aprovações — aguardando decisão de um Gestor
              Comercial/Administrador.
            </p>
          ) : null}
          {aiRun.status === "sem_provedor" ? (
            <p className="font-sans text-[11px] text-text-muted">
              Nenhum provedor de IA configurado para esta organização.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Mensagem original
        </h4>
        <p className="font-sans text-xs text-text">{lead.message ?? "Sem mensagem registrada."}</p>
        <p className="font-sans text-[11px] text-text-muted">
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

      {isConverted ? (
        <div className="flex flex-col gap-2 rounded-ds border border-success bg-success-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-success">
            Convertido
          </h4>
          <p className="font-sans text-xs text-text">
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
        <div className="flex flex-col gap-2 rounded-ds border border-warning bg-warning-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-warning">
            Possíveis empresas correspondentes
          </h4>
          <p className="font-sans text-xs text-text">
            {lead.ambiguousMatches.length} correspondência(s) ambígua(s) encontrada(s). A resolução
            automática desta lista faz parte da fila de Comunicações (Fase 5) — por enquanto,
            converta manualmente escolhendo a empresa certa abaixo.
          </p>
        </div>
      ) : (
        <EmptyState
          title="Nenhuma empresa associada ainda"
          description="Este lead ainda não tem uma empresa correspondente identificada. Converta manualmente escolhendo a empresa no botão acima."
        />
      )}
    </div>
  );
}
