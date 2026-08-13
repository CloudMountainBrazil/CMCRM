import { useEffect, useRef, useState } from "react";
import { Badge, type BadgeVariant, Button, EmptyState } from "design-system";
import { influenceBadge } from "../people/format.js";
import {
  enrichAccountIntelligence,
  getAccountIntelligence,
  type AccountIntelligenceRunDto,
} from "../../api/account-intelligence.js";
import { ApiError } from "../../api/client.js";
import type { CompanyDetailDto } from "../../api/companies.js";

const STATUS_BADGE: Record<string, { label: string; variant: BadgeVariant }> = {
  em_execucao: { label: "Em execução", variant: "warning" },
  concluido: { label: "Concluído", variant: "success" },
  falha: { label: "Falha", variant: "danger" },
  sem_provedor: { label: "Sem provedor de IA", variant: "inactive" },
  orcamento_excedido: { label: "Orçamento excedido", variant: "danger" },
};

/**
 * Fase 4 do doc 14 (§4.2) — **grafia unificada**. Este painel usava `alto/medio/baixo` enquanto
 * `people.influence` (coluna de banco) usa `alta/media/baixa`, e o Badge exibia o valor CRU, sem
 * tradução: a tela mostrava literalmente "medio", em minúsculas e sem acento.
 *
 * A correção é na leitura, via `influenceBadge`, que aceita as duas grafias e devolve rótulo em
 * português. Vale mais aqui do que na outra tela: estes valores vêm da saída de um LLM, então
 * depender de o modelo escolher exatamente uma das formas nunca foi seguro.
 */

/**
 * Aba "Inteligência" da Empresa 360 (doc 12 §3 Fase 16) — antes `ModuleNotBuiltYet`. Mostra a
 * última execução real do agente `inteligencia-conta` (`GET /companies/:id/account-
 * intelligence`); conta estratégica já traz análise automática ao carregar (gatilho real de
 * `CompaniesService`), conta comum começa vazia com o botão "Enriquecer" (sob demanda, mesmo
 * padrão de polling de `AdminAiAgentCommunicationTestPage`).
 */
export function AccountIntelligencePanel({ company }: { company: CompanyDetailDto }) {
  const [run, setRun] = useState<AccountIntelligenceRunDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contactsNotice, setContactsNotice] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  function stopPolling() {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  function startPolling() {
    stopPolling();
    pollRef.current = window.setInterval(() => {
      getAccountIntelligence(company.id).then((updated) => {
        setRun(updated);
        if (updated?.status !== "em_execucao") stopPolling();
      });
    }, 2000);
  }

  useEffect(() => {
    let cancelled = false;
    getAccountIntelligence(company.id)
      .then((data) => {
        if (cancelled) return;
        setRun(data);
        if (data?.status === "em_execucao") startPolling();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      stopPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id]);

  async function handleEnrich() {
    setTriggering(true);
    setError(null);
    setContactsNotice(null);
    try {
      const result = await enrichAccountIntelligence(company.id);
      // Achado real de revisão de segurança/QA desta fase: uma falha só na etapa de contatos
      // (ex. Econodata sem credencial) ficava invisível até o polling seguinte — a análise de
      // IA roda mesmo assim (melhor esforço), mas o usuário precisa saber que os contatos não
      // foram atualizados de verdade, não presumir que "Concluído" significa contato novo.
      if (result.contactsError)
        setContactsNotice(`Contatos não atualizados: ${result.contactsError}`);
      const first = await getAccountIntelligence(company.id);
      setRun(first);
      if (first?.status === "em_execucao") startPolling();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível iniciar a análise de inteligência de conta.",
      );
    } finally {
      setTriggering(false);
    }
  }

  if (loading) {
    return (
      <EmptyState title="Carregando…" description="Buscando a última análise real desta conta." />
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <div className="flex flex-col gap-0.5">
          <span className="font-sans text-xs font-semibold text-text">
            {company.isStrategic
              ? "Conta estratégica — enriquecimento automático real (doc 12 Fase 16)"
              : "Conta comum — enriquecimento sob demanda"}
          </span>
          <span className="font-sans text-[11px] text-text-muted">
            Contatos via Econodata + mapa de influência/SOW/poder de compra sintetizados por IA a
            partir de dado real.
          </span>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={triggering || run?.status === "em_execucao"}
          onClick={() => void handleEnrich()}
        >
          {triggering || run?.status === "em_execucao" ? "Enriquecendo…" : "Enriquecer"}
        </Button>
      </div>

      {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
      {contactsNotice ? (
        <p className="font-sans text-[12px] text-warning">{contactsNotice}</p>
      ) : null}

      {!run ? (
        <EmptyState
          title="Nenhuma análise gerada ainda"
          description="Clique em 'Enriquecer' para buscar contatos reais e gerar a análise real de inteligência de conta."
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between rounded-ds border border-border bg-surface px-3.5 py-2.5">
            <span className="font-sans text-[11px] text-text-muted">
              {run.triggerType === "automatico" ? "Disparo automático" : "Disparo manual"} ·{" "}
              {new Date(run.createdAt).toLocaleString("pt-BR")}
            </span>
            <Badge variant={STATUS_BADGE[run.status]?.variant ?? "inactive"}>
              {STATUS_BADGE[run.status]?.label ?? run.status}
            </Badge>
          </div>

          {run.errorMessage ? (
            <p className="font-sans text-[12px] text-danger">{run.errorMessage}</p>
          ) : null}

          {run.output ? (
            <>
              <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3.5 py-3">
                <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Visão geral
                </h4>
                <p className="font-sans text-xs text-text">{run.output.summary}</p>
              </div>

              {run.output.sowEstimate || run.output.purchasingPower ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {run.output.sowEstimate ? (
                    <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3.5 py-3">
                      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                        Share of Wallet (estimativa)
                      </h4>
                      <p className="font-sans text-xs text-text">{run.output.sowEstimate}</p>
                    </div>
                  ) : null}
                  {run.output.purchasingPower ? (
                    <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3.5 py-3">
                      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                        Poder de compra
                      </h4>
                      <Badge
                        variant={influenceBadge(run.output.purchasingPower)?.variant ?? "inactive"}
                      >
                        {influenceBadge(run.output.purchasingPower)?.label ??
                          run.output.purchasingPower}
                      </Badge>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
                <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Mapa de influência
                </h4>
                {/* `influenceMap` pode estar ausente: o runtime de agentes (agent-runtime.ts) permite o modelo responder
                    em texto livre sem chamar nenhuma ferramenta terminal quando não há dado real para analisar — mesmo
                    caminho honesto já usado pelos outros 7 agentes, nunca uma estrutura fabricada para preencher a tela. */}
                {!run.output.influenceMap || run.output.influenceMap.length === 0 ? (
                  <p className="font-sans text-xs text-text-muted">
                    Nenhum contato real disponível para avaliar ainda.
                  </p>
                ) : (
                  run.output.influenceMap.map((entry, index) => (
                    <div
                      key={`${entry.name}-${index}`}
                      className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex-1 font-sans text-xs font-semibold text-text">
                          {entry.name}
                          {entry.role ? ` · ${entry.role}` : ""}
                        </span>
                        <Badge
                          variant={influenceBadge(entry.influenceLevel)?.variant ?? "inactive"}
                        >
                          {influenceBadge(entry.influenceLevel)?.label ?? entry.influenceLevel}
                        </Badge>
                      </div>
                      <span className="font-sans text-[11px] text-text-muted">
                        {entry.evidence}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {run.evidence ? (
                <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3.5 py-3">
                  <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Evidência
                  </h4>
                  <p className="font-sans text-[11px] text-text-muted">{run.evidence}</p>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
