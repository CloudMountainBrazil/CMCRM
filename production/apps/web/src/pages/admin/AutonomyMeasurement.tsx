import { useState } from "react";
import { Badge, Button, SectionCard, SkeletonStack } from "design-system";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatEventDate } from "../../shared/datetime.js";
import { ApiError } from "../../api/client.js";
import {
  decidePromotion,
  getEligibility,
  listPromotionProposals,
  type EligibilityRowDto,
  type PromotionProposalDto,
  type PromotionThresholdDto,
  type UndoVerdict,
} from "../../api/ai-autonomy.js";

/**
 * Fase 0 do doc 20 — as três seções que transformam a tela de Autonomia num instrumento de
 * medição, e não apenas num painel de configuração.
 *
 * Fica em componente próprio, acima dos cartões de agente e sem tocá-los: os cartões são
 * contrato de duas specs e2e (`phase2-ai-runtime-cost-and-governance.spec.ts` ancora em
 * `#autonomy-select-<agente>` e no div que o contém), e a granularidade desta medição é o
 * `actionType`, não o agente — misturar as duas coisas na mesma superfície esconderia
 * justamente o que a fase existe para mostrar.
 */

function formatRate(rate: number | null): string {
  if (rate === null) return "—";
  return `${(rate * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

const VERDICT_LABEL: Record<UndoVerdict, string> = {
  reverte: "Reverte de fato",
  reverte_com_lacuna: "Reverte, mas falta o valor anterior",
  nao_reverte: "Não reverte",
};

/**
 * Fase 1 do doc 20 — a coluna "Desfazer" responde UMA pergunta: a ação pode ser revertida?
 * Rótulo curto porque a coluna é estreita; o texto completo do veredito continua na seção de
 * elegibilidade abaixo, junto do motivo lido do código.
 */
const SHORT_VERDICT_LABEL: Record<UndoVerdict, string> = {
  reverte: "Reverte",
  reverte_com_lacuna: "Com lacuna",
  nao_reverte: "Não reverte",
};

const VERDICT_VARIANT: Record<UndoVerdict, "success" | "warning" | "danger"> = {
  reverte: "success",
  reverte_com_lacuna: "warning",
  nao_reverte: "danger",
};

/**
 * A frase que impede "100% de aceite" de aparecer sozinho. Com `n` decisões e nenhuma
 * rejeição, o limite superior do IC 95% para a rejeição real é ~`3/n` (regra dos três) — é a
 * diferença entre "aceito 3 de 3" e "aceito 47 de 48", que a taxa nua apresenta como iguais.
 */
function uncertaintyNote(row: PromotionProposalDto["acceptance"]): string | null {
  if (row.rejectionUpperBound === null || row.humanDecisions === 0) return null;
  return `sem nenhuma rejeição em ${row.humanDecisions} ${row.humanDecisions === 1 ? "decisão" : "decisões"}, a rejeição real pode chegar a ${Math.round(row.rejectionUpperBound * 100)}%`;
}

export function AutonomyMeasurement() {
  const [error, setError] = useState<string | null>(null);
  const [decidingType, setDecidingType] = useState<string | null>(null);

  const query = useAsyncData<{
    threshold: PromotionThresholdDto;
    proposals: PromotionProposalDto[];
    eligibility: EligibilityRowDto[];
  }>(async () => {
    try {
      const [proposalsResult, eligibility] = await Promise.all([
        listPromotionProposals(),
        getEligibility(),
      ]);
      return { ...proposalsResult, eligibility };
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "a medição de autonomia"), { cause: err });
    }
  }, []);

  async function handleDecide(actionType: string, state: "aprovada" | "recusada") {
    setDecidingType(actionType);
    setError(null);
    try {
      await decidePromotion(actionType, { state });
      query.refetch();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível registrar a decisão de promoção.",
      );
    } finally {
      setDecidingType(null);
    }
  }

  if (query.loading) return <SkeletonStack />;
  if (query.error && !query.data) {
    return <InlineError message={query.error.message} variant="banner" />;
  }

  const threshold = query.data?.threshold;
  const proposals = query.data?.proposals ?? [];
  const eligibility = query.data?.eligibility ?? [];
  const ready = proposals.filter((item) => item.meetsThreshold && !item.automatic);
  const automatic = proposals.filter((item) => item.automatic);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {error ? <InlineError message={error} /> : null}

      <SectionCard
        title="Aceitação por tipo de ação"
        description={
          threshold
            ? `Taxa = aprovados ÷ (aprovados + rejeitados), ignorando pendentes. Decisões dos últimos ${threshold.windowDays} dias; pendentes contados sem janela, porque pendência acumulada é um problema próprio.`
            : undefined
        }
        className="min-w-0"
        bodyClassName="min-w-0"
      >
        {/*
          Modo estreito, medido e não presumido: abaixo de `md` a tabela some e as mesmas seis
          informações viram uma lista de pares rótulo/valor. Não é preferência de estilo — a
          prova visual desta fase mostrou o cartão empurrando o layout de Administração para
          fora da viewport em 360 e 768, cortando à direita inclusive o cartão N0, que não é
          desta fase. O achado de fundo está registrado no §5 do doc 20: o container de conteúdo
          do `AdminLayout` (`mx-auto flex min-w-0 flex-1 flex-col`) não tem largura restrita, e
          num flex column `min-w-0` não impede o item de estourar pelo próprio `min-content` —
          então NENHUM `overflow-x-auto` abaixo dele ganha largura de referência para rolar.
          Corrigir isso é mexer no layout de vinte telas de Administração, e não é trabalho desta
          fase; não depender de rolagem horizontal é.
        */}
        <div className="hidden min-w-0 overflow-x-auto md:block">
          <table className="w-full border-collapse font-sans text-[12px]">
            <caption className="sr-only">
              Taxa de aceite, decisões humanas e pendências por tipo de ação da IA
            </caption>
            <thead>
              <tr className="border-b border-border text-left text-[11px] text-text-muted">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Tipo de ação
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Aceite
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Decisões humanas
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Pessoas
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Pendentes
                </th>
                <th scope="col" className="py-2 font-medium">
                  Desfazer
                </th>
              </tr>
            </thead>
            <tbody>
              {proposals.map((item) => {
                const note = uncertaintyNote(item.acceptance);
                return (
                  <tr key={item.actionType} className="border-b border-border/60 align-top">
                    <th scope="row" className="py-2 pr-3 text-left font-semibold text-text">
                      {item.label}
                      <span className="block font-normal text-[11px] text-text-muted">
                        {item.actionType}
                      </span>
                    </th>
                    <td className="py-2 pr-3 text-text">
                      <span className="font-semibold">
                        {formatRate(item.acceptance.acceptanceRate)}
                      </span>
                      {note ? (
                        <span className="block text-[11px] text-text-muted">{note}</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-text">
                      {item.acceptance.approved} aprovadas · {item.acceptance.rejected} rejeitadas
                      <span className="block text-[11px] text-text-muted">
                        {item.acceptance.humanDecisions === 0
                          ? "nenhuma decisão humana na janela"
                          : `última em ${formatEventDate(item.acceptance.lastDecisionAt)}`}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-text">{item.acceptance.distinctDeciders}</td>
                    <td className="py-2 pr-3 text-text">
                      {item.acceptance.pending}
                      {item.acceptance.oldestPendingAt ? (
                        <span className="block text-[11px] text-text-muted">
                          mais antiga de {formatEventDate(item.acceptance.oldestPendingAt)}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={VERDICT_VARIANT[item.undoVerdict]}>
                          {SHORT_VERDICT_LABEL[item.undoVerdict]}
                        </Badge>
                        {item.blockedByD02 ? <Badge variant="danger">D02</Badge> : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* As mesmas seis informações da tabela, empilhadas, para telas estreitas. */}
        <ul className="flex min-w-0 flex-col gap-2 md:hidden">
          {proposals.map((item) => {
            const note = uncertaintyNote(item.acceptance);
            return (
              <li
                key={item.actionType}
                className="min-w-0 rounded-ds border border-border px-3 py-2"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-sans text-[13px] font-semibold text-text">
                    {item.label}
                  </span>
                  <span className="font-sans text-[13px] font-semibold text-text">
                    {formatRate(item.acceptance.acceptanceRate)}
                  </span>
                </div>
                <p className="font-sans text-[11px] text-text-muted">{item.actionType}</p>
                <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-sans text-[11px] text-text-muted">
                  <div className="flex gap-1">
                    <dt>Decisões:</dt>
                    <dd className="text-text">
                      {item.acceptance.approved} sim · {item.acceptance.rejected} não
                    </dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>Pessoas:</dt>
                    <dd className="text-text">{item.acceptance.distinctDeciders}</dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>Pendentes:</dt>
                    <dd className="text-text">{item.acceptance.pending}</dd>
                  </div>
                </dl>
                {note ? <p className="mt-1 font-sans text-[11px] text-text-muted">{note}</p> : null}
                <div className="mt-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant={VERDICT_VARIANT[item.undoVerdict]}>
                      {SHORT_VERDICT_LABEL[item.undoVerdict]}
                    </Badge>
                    {item.blockedByD02 ? <Badge variant="danger">D02</Badge> : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {podeAfirmarVazio(query.error) && proposals.length === 0 ? (
          <p className="pt-2 font-sans text-[12px] text-text-muted">
            Nenhuma ação de IA proposta nesta organização ainda.
          </p>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Propostas de promoção"
        description={
          threshold
            ? `Um tipo de ação só é proposto quando passa dos ${Math.round(threshold.minAcceptanceRate * 100)}% de aceite sobre no mínimo ${threshold.minHumanDecisions} decisões humanas, de pelo menos ${threshold.minDistinctDeciders} pessoas distintas — e quando o desfazer o reverte de fato. Quem decide é você (D03); o sistema nunca promove sozinho.`
            : undefined
        }
        bodyClassName="flex flex-col gap-2"
      >
        {automatic.length > 0 ? (
          <div className="flex flex-col gap-2">
            {automatic.map((item) => (
              <div
                key={item.actionType}
                className="flex flex-wrap items-center justify-between gap-2 rounded-ds border border-border bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-sans text-[13px] font-semibold text-text">{item.label}</div>
                  <p className="font-sans text-[11px] text-text-muted">
                    Executando automaticamente. Toda ação continua gravando origem, agente, execução
                    e entrada de desfazer.
                  </p>
                </div>
                <Button
                  id={`promotion-revoke-${item.actionType}`}
                  variant="secondary"
                  className="h-8 px-2.5 text-[11px]"
                  disabled={decidingType === item.actionType}
                  onClick={() => void handleDecide(item.actionType, "recusada")}
                >
                  Voltar para aprovação
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {ready.length === 0 && automatic.length === 0 ? (
          <p id="promotion-empty" className="font-sans text-[12px] text-text-muted">
            Nenhum tipo de ação atingiu o limiar ainda. Isso é o resultado esperado enquanto as
            decisões vierem de execução de suíte e não de uso humano — a medição é por organização,
            e o número que promove é o desta aqui.
          </p>
        ) : null}

        {ready.map((item) => (
          <div
            key={item.actionType}
            id={`promotion-proposal-${item.actionType}`}
            className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3 py-3"
          >
            <div>
              <div className="font-sans text-[13px] font-semibold text-text">{item.label}</div>
              <p className="font-sans text-[12px] text-text">
                Aceito {item.acceptance.approved} de {item.acceptance.humanDecisions} vezes por{" "}
                {item.acceptance.distinctDeciders} pessoas diferentes — promover para automático?
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                id={`promotion-approve-${item.actionType}`}
                variant="primary"
                className="h-8 px-3 text-xs"
                disabled={decidingType === item.actionType}
                onClick={() => void handleDecide(item.actionType, "aprovada")}
              >
                Promover para automático
              </Button>
              <Button
                variant="secondary"
                className="h-8 px-3 text-xs"
                disabled={decidingType === item.actionType}
                onClick={() => void handleDecide(item.actionType, "recusada")}
              >
                Manter com aprovação
              </Button>
            </div>
          </div>
        ))}

        {proposals
          .filter((item) => !item.meetsThreshold && !item.automatic)
          .map((item) => (
            <div
              key={item.actionType}
              className="rounded-ds border border-border bg-surface px-3 py-2"
            >
              <div className="font-sans text-[12px] font-semibold text-text">{item.label}</div>
              <ul className="mt-1 list-disc pl-4 font-sans text-[11px] text-text-muted">
                {item.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          ))}
      </SectionCard>

      <SectionCard
        title="O desfazer reverte de fato?"
        description="Auditoria por tipo de ação, lida do código que executa o desfazer — não da existência de uma linha no log. Só o que reverte de fato é promovível (D05)."
        bodyClassName="flex flex-col gap-2"
      >
        {eligibility.map((item) => (
          <div
            key={item.actionType}
            id={`eligibility-${item.actionType}`}
            className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-3 py-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-sans text-[13px] font-semibold text-text">{item.label}</div>
              <Badge variant={VERDICT_VARIANT[item.undoVerdict]}>
                {VERDICT_LABEL[item.undoVerdict]}
              </Badge>
            </div>
            <p className="font-sans text-[11px] text-text-muted">{item.undoReason}</p>
            <p className="font-sans text-[11px] text-text-muted">
              {item.undoEntries} {item.undoEntries === 1 ? "entrada" : "entradas"} de desfazer nesta
              organização · {item.undoneEntries} já{" "}
              {item.undoneEntries === 1 ? "desfeita" : "desfeitas"}
              {item.entriesMissingPreviousValue > 0
                ? ` · ${item.entriesMissingPreviousValue} sem valor anterior gravado (o desfazer recusaria)`
                : ""}
              {item.blockedByD02 ? " · fora da promoção pela D02" : ""}
            </p>
          </div>
        ))}
      </SectionCard>
    </div>
  );
}
