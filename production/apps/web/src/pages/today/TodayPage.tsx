import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, type NavigateFn } from "@tanstack/react-router";
import {
  Badge,
  type BadgeVariant,
  Button,
  Checkbox,
  DistributionPieChart,
  EmptyState,
  MeterTile,
  PipelineFunnelChart,
  SkeletonStack,
  StatTile,
} from "design-system";
import {
  generateDailyBriefing,
  getDigestPreferences,
  getTodayOverview,
  saveDigestPreferences,
  saveMyDayPreferences,
  type DigestChannel,
  type DigestPreferencesDto,
  type MyDayBlock,
  type TodayOverviewDto,
} from "../../api/today.js";
import { decideApprovalItem } from "../../api/approvals.js";
import { ApiError } from "../../api/client.js";
import { formatCurrencyBRL, formatDeltaPct, formatDeltaPts } from "./format.js";

/**
 * **Meu Dia — o centro de operação** (doc 14 §2 Fase 6, escopo 2; D17).
 *
 * A tela era um mostruário de indicadores: 7 requisições independentes, aprovações só da
 * categoria `ia`, e o mesmo conteúdo para vendedor e gestor. Agora ela responde à pergunta que
 * o usuário faz ao abrir o CRM de manhã — *o que exige a minha decisão hoje?* — em quatro
 * blocos, com **uma** requisição (`GET /today/overview`).
 *
 * **Layout fixo, blocos opcionais** (decisão do dono do produto, D17): a posição de cada bloco
 * é a mesma para todo mundo; o que muda é quais estão ligados, salvo por usuário. "Central de
 * pendências" não é desligável — é a razão de a tela existir.
 *
 * Fase 2 (doc 18 §2 item 2): componente decomposto (cc83 → orquestrador + 8 subcomponentes
 * abaixo, um por bloco do painel + a personalização). Cada bloco já tinha seu próprio
 * comentário `BLOCO N` delimitando a seção no JSX original — a decomposição segue exatamente
 * esses limites, sem mudar nenhuma prop consumida (mesmo dado, mesma renderização, mesmos
 * callbacks). Comportamento provado igual por `TodayPage.test.tsx` (baseline escrito e verde
 * ANTES da decomposição, sem alterar nenhuma asserção depois).
 */

const BLOCK_LABELS: Record<MyDayBlock, string> = {
  pendencias: "Central de pendências",
  painel_comercial: "Painel comercial",
  briefing: "Briefing do dia",
  foco: "Foco e contas em risco",
  metas_pessoais: "Minhas metas",
  agenda: "Agenda e tarefas",
  equipe: "Equipe",
};

const OPTIONAL_BLOCKS: MyDayBlock[] = [
  "painel_comercial",
  "briefing",
  "foco",
  "metas_pessoais",
  "agenda",
  "equipe",
];

const SEVERITY_BADGE: Record<string, BadgeVariant> = {
  critico: "danger",
  alto: "danger",
  medio: "warning",
  baixo: "inactive",
};

const TARGET_BADGE: Record<string, BadgeVariant> = {
  atingida: "success",
  no_caminho: "success",
  em_risco: "danger",
  sem_dado: "inactive",
};

const TARGET_LABEL: Record<string, string> = {
  atingida: "Atingida",
  no_caminho: "No caminho",
  em_risco: "Em risco",
  sem_dado: "Sem dado",
};

/**
 * Progresso de meta respeitando a UNIDADE da métrica: "0 de 1.500.000" sem moeda, ao lado de
 * um rótulo que diz "Receita ganha", é o tipo de número que o leitor tem de adivinhar.
 */
function formatTargetProgress(actual: number, target: number, unit: string): string {
  if (unit === "BRL" || unit === "moeda") {
    return `${formatCurrencyBRL(actual)} de ${formatCurrencyBRL(target)}`;
  }
  const suffix = unit && unit !== "count" ? ` ${unit}` : "";
  return `${actual.toLocaleString("pt-BR")} de ${target.toLocaleString("pt-BR")}${suffix}`;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-4 py-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            {title}
          </h2>
          {subtitle ? <p className="font-sans text-[11px] text-text-muted">{subtitle}</p> : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** BLOCO 1 — central de pendências. Sempre visível (não é desligável). */
function PendingSection({
  pending,
  pendingCount,
  navigate,
  onDecide,
}: {
  pending: TodayOverviewDto["pending"];
  pendingCount: number;
  navigate: NavigateFn;
  onDecide: (approvalId: string, itemId: string, decision: "aprovado" | "rejeitado") => void;
}) {
  return (
    <Section
      title="Central de pendências"
      subtitle={
        pendingCount === 0
          ? "Nada exige sua decisão agora."
          : `${pendingCount} ${pendingCount === 1 ? "item espera" : "itens esperam"} por você`
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">
            Aprovações ({pending.approvals.length})
          </h3>
          {pending.approvals.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">Nenhuma aprovação pendente.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pending.approvals.slice(0, 6).map((approval) => (
                <li
                  key={approval.id}
                  className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={approval.overdue ? "danger" : "warning"}>
                      {approval.categoryLabel}
                    </Badge>
                    <span className="font-sans text-[13px] font-medium text-text">
                      {approval.subject}
                    </span>
                  </div>
                  <p className="font-sans text-[11px] text-text-muted">
                    {approval.pendingItems} de {approval.totalItems} item(ns) pendente(s)
                    {approval.requiredTierLevel !== null
                      ? ` · alçada nível ${approval.requiredTierLevel}`
                      : ""}
                    {approval.deadlineAt
                      ? ` · prazo ${formatDate(approval.deadlineAt)}${approval.overdue ? " (vencido)" : ""}`
                      : ""}
                    {approval.requestedByUserName
                      ? ` · pedido por ${approval.requestedByUserName}`
                      : ""}
                  </p>
                  {approval.items.length > 0 ? (
                    <ul className="flex flex-col gap-1.5">
                      {approval.items.slice(0, 3).map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="font-sans text-[12px] text-text-soft">{item.label}</span>
                          <span className="flex gap-2">
                            <Button onClick={() => onDecide(approval.id, item.id, "aprovado")}>
                              Aprovar
                            </Button>
                            <Button
                              variant="secondary"
                              onClick={() => onDecide(approval.id, item.id, "rejeitado")}
                            >
                              Rejeitar
                            </Button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => navigate({ to: "/app/approvals" })}
                    className="self-start font-sans text-[11px] font-medium text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Abrir fila completa
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">
            Recomendações de IA ({pending.aiRecommendations.length})
          </h3>
          {pending.aiRecommendations.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">Nenhuma recomendação pendente.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pending.aiRecommendations.slice(0, 4).map((item) => (
                <li
                  key={item.itemId}
                  className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2"
                >
                  <span className="font-sans text-[13px] font-medium text-text">{item.title}</span>
                  {item.reason ? (
                    <p className="font-sans text-[11px] text-text-muted">{item.reason}</p>
                  ) : null}
                  <div className="flex gap-2">
                    <Button onClick={() => onDecide(item.approvalId, item.itemId, "aprovado")}>
                      Aprovar
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => onDecide(item.approvalId, item.itemId, "rejeitado")}
                    >
                      Rejeitar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PendingList
          title="Tarefas vencidas"
          items={pending.overdueTasks.map((task) => ({
            id: task.id,
            label: task.title,
            detail: `venceu em ${formatDate(task.dueAt)}`,
          }))}
          onOpen={() => navigate({ to: "/app/tasks" })}
        />
        <PendingList
          title="Fechamentos atrasados"
          items={pending.overdueClosings.map((opportunity) => ({
            id: opportunity.id,
            label: opportunity.name,
            detail: `${opportunity.daysOverdue} dia(s) · ${formatCurrencyBRL(opportunity.value)}`,
          }))}
          onOpen={() => navigate({ to: "/app/opportunities" })}
        />
        <PendingList
          title="Aguardando resposta"
          items={pending.waitingCommunications.map((communication) => ({
            id: communication.id,
            label: communication.contactName ?? communication.channel,
            detail: `última mensagem ${formatDate(communication.lastMessageAt)}`,
          }))}
          onOpen={() => navigate({ to: "/app/communications" })}
        />
        <PendingList
          title="Revisões pendentes"
          items={pending.ambiguousLeads.map((lead) => ({
            id: lead.id,
            label: lead.contactName ?? "Lead sem nome",
            detail: `${lead.matches} correspondência(s)`,
          }))}
          onOpen={() => navigate({ to: "/app/leads" })}
        />
      </div>
    </Section>
  );
}

/** BLOCO 2 — painel comercial. */
function CommercialPanelSection({
  commercial,
  funnelTotal,
  hasRealOrigins,
}: {
  commercial: TodayOverviewDto["commercial"];
  funnelTotal: number;
  hasRealOrigins: boolean;
}) {
  return (
    <Section title="Painel comercial">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Pipeline sob sua responsabilidade"
          value={formatCurrencyBRL(commercial.pipelineOwned.value)}
          delta={
            commercial.pipelineOwned.deltaPct !== undefined
              ? {
                  text: formatDeltaPct(commercial.pipelineOwned.deltaPct),
                  trend: commercial.pipelineOwned.trend,
                }
              : undefined
          }
          sparklinePoints={commercial.pipelineOwned.sparkline}
        />
        <StatTile
          label="Tempo médio de resposta"
          value={`${commercial.avgResponseTimeHours.value.toFixed(1)} h`}
          delta={
            commercial.avgResponseTimeHours.deltaPct !== undefined
              ? {
                  text: formatDeltaPct(commercial.avgResponseTimeHours.deltaPct),
                  trend: commercial.avgResponseTimeHours.trend,
                }
              : undefined
          }
          sparklinePoints={commercial.avgResponseTimeHours.sparkline}
        />
        <StatTile
          label="Aprovação das recomendações de IA"
          value={`${Math.round(commercial.aiRecommendationApprovalRate.value)}%`}
          delta={
            commercial.aiRecommendationApprovalRate.deltaPts !== undefined
              ? {
                  text: formatDeltaPts(commercial.aiRecommendationApprovalRate.deltaPts),
                  trend: commercial.aiRecommendationApprovalRate.trend,
                }
              : undefined
          }
          sparklinePoints={commercial.aiRecommendationApprovalRate.sparkline}
        />
        {commercial.monthTarget ? (
          <MeterTile
            label={`Meta: ${commercial.monthTarget.label}`}
            valueLabel={`${Math.round(commercial.monthTarget.attainmentRatio * 100)}%`}
            pct={Math.max(0, Math.min(1, commercial.monthTarget.attainmentRatio)) * 100}
            caption={formatTargetProgress(
              commercial.monthTarget.actualValue,
              commercial.monthTarget.targetValue,
              commercial.monthTarget.unit,
            )}
          />
        ) : (
          <MeterTile
            label="Cobertura de stakeholders"
            valueLabel={`${commercial.stakeholderCoverage.coveredCount}/${commercial.stakeholderCoverage.totalCount}`}
            pct={
              commercial.stakeholderCoverage.totalCount === 0
                ? 0
                : (commercial.stakeholderCoverage.coveredCount /
                    commercial.stakeholderCoverage.totalCount) *
                  100
            }
            caption="Oportunidades abertas com decisor mapeado"
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Funil</h3>
          {funnelTotal > 0 ? (
            // O funil tem largura mínima real (6 etapas com rótulo): em 390px ele
            // transbordava, sobrepondo os rótulos. Rola por dentro, como o resto do
            // conteúdo largo do produto — a página nunca rola na horizontal.
            <div className="overflow-x-auto">
              <div className="min-w-[520px]">
                <PipelineFunnelChart
                  stages={commercial.pipelineOwned.funnel.map((stage) => ({
                    key: stage.key,
                    label: stage.label,
                    value: stage.value,
                  }))}
                  formatValue={(value) => formatCurrencyBRL(value)}
                />
              </div>
            </div>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma oportunidade aberta na sua carteira — sem funil para mostrar.
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">
            Oportunidades abertas por origem
          </h3>
          {hasRealOrigins ? (
            // Largura limitada: sem isto, a pizza esticava para a coluna inteira e ficava
            // com o dobro da altura do funil ao lado, desalinhando a linha inteira.
            <div className="max-w-[300px]">
              <DistributionPieChart
                slices={commercial.originDistribution}
                formatValue={(value) => String(value)}
              />
            </div>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma oportunidade aberta tem origem registrada — uma pizza de uma fatia só não diz
              nada.
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}

/** BLOCO 3 — briefing do dia. */
function BriefingSection({
  briefing,
  briefingBusy,
  onGenerate,
}: {
  briefing: TodayOverviewDto["briefing"];
  briefingBusy: boolean;
  onGenerate: () => void;
}) {
  return (
    <Section
      title="Briefing do dia"
      subtitle={
        briefing.generatedAt
          ? `Gerado hoje às ${formatTime(briefing.generatedAt)} · uma chamada de IA por dia`
          : "Uma chamada de IA por dia, sob pedido — nada é gerado sozinho."
      }
      action={
        briefing.status === "concluido" ? null : (
          <Button onClick={onGenerate} disabled={briefingBusy || briefing.status === "em_execucao"}>
            {briefingBusy || briefing.status === "em_execucao" ? "Gerando…" : "Gerar briefing"}
          </Button>
        )
      }
    >
      {briefing.lines.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {briefing.lines.map((line) => (
            <li key={line} className="font-sans text-[13px] text-text">
              • {line}
            </li>
          ))}
        </ul>
      ) : briefing.status === "falha" ? (
        <InlineError
          message={
            briefing.errorMessage
              ? `A geração do briefing falhou: ${briefing.errorMessage}`
              : "A geração do briefing falhou."
          }
        />
      ) : (
        <p className="font-sans text-[12px] text-text-muted">
          {briefing.status === "em_execucao"
            ? "Gerando o briefing de hoje…"
            : "Nenhum briefing gerado hoje."}
        </p>
      )}
    </Section>
  );
}

/** BLOCO 4 — foco e contas em risco. */
function FocusSection({ focus }: { focus: TodayOverviewDto["focus"] }) {
  return (
    <Section title="Foco e contas em risco">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">
            As 3 oportunidades do dia
          </h3>
          {focus.opportunities.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma oportunidade aberta na sua carteira.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {focus.opportunities.map((opportunity) => (
                <li
                  key={opportunity.id}
                  className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans text-[13px] font-medium text-text">
                      {opportunity.name}
                    </span>
                    <Badge variant={SEVERITY_BADGE[opportunity.severity] ?? "inactive"}>
                      {formatCurrencyBRL(opportunity.value)}
                    </Badge>
                  </div>
                  <p className="font-sans text-[11px] text-text-muted">
                    {opportunity.why.join(" · ") || "Sem fator de risco registrado."}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Contas em risco</h3>
          {focus.riskSeriesIncomplete ? (
            <p className="font-sans text-[11px] text-warning">
              A série de saúde por conta ainda não tem dois dias — não há como afirmar queda.
              Mostrando as contas com pior saúde atual.
            </p>
          ) : null}
          {focus.accountsAtRisk.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhum snapshot de saúde de conta registrado ainda.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {focus.accountsAtRisk.map((account) => (
                <li
                  key={account.companyId}
                  className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans text-[13px] font-medium text-text">
                      {account.name}
                    </span>
                    <span className="font-sans text-[12px] text-text">
                      {account.score}
                      {account.delta !== null ? (
                        <span className="text-danger"> ({account.delta})</span>
                      ) : null}
                    </span>
                  </div>
                  {account.topFactor ? (
                    <p className="font-sans text-[11px] text-text-muted">{account.topFactor}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Bloco "metas pessoais" — visível só para o próprio usuário, inclusive administrador. */
function PersonalTargetsSection({
  personalTargets,
}: {
  personalTargets: TodayOverviewDto["personalTargets"];
}) {
  return (
    <Section
      title="Minhas metas"
      subtitle="Metas pessoais — visíveis só para você, inclusive para o administrador."
    >
      {personalTargets.length === 0 ? (
        <p className="font-sans text-[12px] text-text-muted">
          Você ainda não criou nenhuma meta pessoal.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {personalTargets.map((target) => (
            <div key={target.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[12px] font-medium text-text">{target.label}</span>
                <Badge variant={TARGET_BADGE[target.status] ?? "inactive"}>
                  {TARGET_LABEL[target.status] ?? target.status}
                </Badge>
              </div>
              <MeterTile
                label={target.metricLabel}
                valueLabel={`${Math.round(target.attainmentRatio * 100)}%`}
                pct={Math.max(0, Math.min(1, target.attainmentRatio)) * 100}
                caption={formatTargetProgress(target.actualValue, target.targetValue, target.unit)}
              />
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/** Bloco "agenda e tarefas". */
function AgendaSection({ agenda }: { agenda: TodayOverviewDto["agenda"] }) {
  return (
    <Section title="Agenda e tarefas">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Reuniões de hoje</h3>
          {agenda.meetings.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">Nenhuma reunião hoje.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {agenda.meetings.map((meeting) => (
                <li key={meeting.id} className="font-sans text-[12px] text-text">
                  {formatTime(meeting.scheduledAt)} · {meeting.title}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Agenda sincronizada</h3>
          {agenda.calendarEvents.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">Nenhum evento hoje.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {agenda.calendarEvents.map((event) => (
                <li key={event.id} className="font-sans text-[12px] text-text">
                  {formatTime(event.startsAt)} · {event.title}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Tarefas</h3>
          {agenda.tasks.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma tarefa em aberto para hoje.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {agenda.tasks.slice(0, 8).map((task) => (
                <li key={task.id} className="font-sans text-[12px] text-text">
                  {task.title} <span className="text-text-muted">· {formatDate(task.dueAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Bloco do gestor — ranking e pontos de intervenção. Só renderiza quando `team` não é nulo. */
function TeamSection({ team }: { team: NonNullable<TodayOverviewDto["team"]> }) {
  return (
    <Section title="Equipe" subtitle="Visível para quem gerencia equipe — ranking e onde intervir.">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Ranking</h3>
          <ul className="flex flex-col gap-1.5">
            {team.ranking.map((member, index) => (
              <li key={member.userId} className="flex items-center justify-between gap-2">
                <span className="font-sans text-[12px] text-text">
                  {index + 1}. {member.name}
                </span>
                <span className="font-sans text-[11px] text-text-muted">
                  ganho 12m {formatCurrencyBRL(member.wonValue12m)} · aberto{" "}
                  {formatCurrencyBRL(member.openValue)}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="font-sans text-[11px] font-medium text-text-muted">Onde intervir</h3>
          {team.interventions.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhum ponto de intervenção detectado.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {team.interventions.map((item) => (
                <li key={item.userId} className="flex flex-col">
                  <span className="font-sans text-[12px] text-text">{item.name}</span>
                  <span className="font-sans text-[11px] text-text-muted">{item.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Painel de personalização — escolha de blocos opcionais + digest proativo (Fase 7, doc 14). */
function PersonalizationPanel({
  isManager,
  isVisible,
  onToggleBlock,
  digestPrefs,
  digestBusy,
  digestError,
  onDigestToggle,
  onDigestChannelChange,
}: {
  isManager: boolean;
  isVisible: (block: MyDayBlock) => boolean;
  onToggleBlock: (block: MyDayBlock, visible: boolean) => void;
  digestPrefs: DigestPreferencesDto | null;
  digestBusy: boolean;
  digestError: string | null;
  onDigestToggle: (enabled: boolean) => void;
  onDigestChannelChange: (channel: DigestChannel) => void;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-4 py-4">
      <p className="font-sans text-[12px] text-text-soft">
        O layout é fixo; escolha quais blocos aparecem. A preferência é salva para o seu usuário. A
        central de pendências não pode ser desligada.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {OPTIONAL_BLOCKS.filter((block) => block !== "equipe" || isManager).map((block) => (
          <label
            key={block}
            htmlFor={`block-${block}`}
            className="flex items-center gap-2 font-sans text-[12px] text-text"
          >
            <Checkbox
              id={`block-${block}`}
              checked={isVisible(block)}
              onChange={(event) => onToggleBlock(block, event.target.checked)}
            />
            {BLOCK_LABELS[block]}
          </label>
        ))}
      </div>

      {/* Fase 7 do doc 14 — digest proativo: entrega o briefing por e-mail/WhatsApp de manhã, sem esperar o usuário abrir a tela. */}
      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <label
          htmlFor="digest-toggle"
          className="flex items-center gap-2 font-sans text-[12px] text-text"
        >
          <Checkbox
            id="digest-toggle"
            checked={digestPrefs?.digestEnabled ?? false}
            disabled={
              !digestPrefs ||
              digestBusy ||
              (!digestPrefs.digestEnabled &&
                !digestPrefs.channelAvailability.email &&
                !digestPrefs.channelAvailability.whatsapp)
            }
            onChange={(event) => onDigestToggle(event.target.checked)}
          />
          Receber digest proativo (o mesmo briefing, entregue de manhã sem precisar abrir o Meu Dia)
        </label>
        {digestPrefs?.digestEnabled ? (
          <div className="ml-6 flex flex-wrap items-center gap-2">
            <span className="font-sans text-[11px] text-text-muted">Canal:</span>
            <select
              id="digest-channel"
              value={digestPrefs.digestChannel ?? ""}
              disabled={digestBusy}
              onChange={(event) => onDigestChannelChange(event.target.value as DigestChannel)}
              className="h-8 rounded-ds border border-border bg-surface px-2 font-sans text-xs text-text"
            >
              <option value="email" disabled={!digestPrefs.channelAvailability.email}>
                E-mail{digestPrefs.channelAvailability.email ? "" : " (não configurado)"}
              </option>
              <option value="whatsapp" disabled={!digestPrefs.channelAvailability.whatsapp}>
                WhatsApp{digestPrefs.channelAvailability.whatsapp ? "" : " (não configurado)"}
              </option>
            </select>
          </div>
        ) : null}
        {digestPrefs &&
        !digestPrefs.channelAvailability.email &&
        !digestPrefs.channelAvailability.whatsapp ? (
          <p className="ml-6 font-sans text-[11px] text-text-muted">
            Nenhum canal configurado nesta organização ainda — fale com o Administrador para
            configurar e-mail (Administração &gt; Integrações) ou WhatsApp antes de ligar o digest.
          </p>
        ) : null}
        {digestError ? <InlineError message={digestError} className="ml-6 text-[11px]" /> : null}
      </div>
    </section>
  );
}

export function TodayPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<TodayOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [digestPrefs, setDigestPrefs] = useState<DigestPreferencesDto | null>(null);
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);

  const load = useCallback(async () => {
    return getTodayOverview();
  }, []);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((overview) => {
        if (!cancelled) setData(overview);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Não foi possível carregar o Meu Dia.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    // A tela fica aberta o dia inteiro: sem esta atualização periódica, a central de pendências
    // envelhece na cara do usuário. **15s** é o intervalo que os hooks antigos usavam e que o
    // e2e de tarefas prova (`tasks-and-my-day.spec.ts`: concluir a tarefa em outro lugar tem de
    // sumi-la daqui em até 20s, sem reload) — mexer nele quebraria uma garantia já provada.
    const timer = window.setInterval(() => {
      load()
        .then((overview) => {
          if (!cancelled) setData(overview);
        })
        .catch(() => undefined);
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [load]);

  const hidden = useMemo(() => new Set(data?.preferences.hiddenBlocks ?? []), [data]);
  const isVisible = (block: MyDayBlock) => !hidden.has(block);

  // Fase 7 do doc 14 — carrega sob demanda (só quando o painel de personalização abre), mesmo
  // espírito de "sem chamada extra até o usuário pedir" já aplicado ao briefing manual.
  useEffect(() => {
    if (!customizing || digestPrefs) return;
    getDigestPreferences()
      .then(setDigestPrefs)
      .catch((err) =>
        setDigestError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível carregar a preferência de digest.",
        ),
      );
  }, [customizing, digestPrefs]);

  async function handleDigestToggle(enabled: boolean) {
    if (!digestPrefs) return;
    setDigestError(null);
    // Ligar sem canal ainda escolhido: usa e-mail se disponível, senão WhatsApp — o usuário
    // pode trocar depois; nunca manda o back-end adivinhar (sempre um valor real enviado).
    const channel: DigestChannel | null = enabled
      ? (digestPrefs.digestChannel ??
        (digestPrefs.channelAvailability.email ? "email" : "whatsapp"))
      : null;
    setDigestBusy(true);
    try {
      const saved = await saveDigestPreferences(enabled, channel);
      setDigestPrefs((current) => (current ? { ...current, ...saved } : current));
    } catch (err) {
      setDigestError(
        err instanceof ApiError ? err.message : "Não foi possível salvar a preferência de digest.",
      );
    } finally {
      setDigestBusy(false);
    }
  }

  async function handleDigestChannelChange(channel: DigestChannel) {
    if (!digestPrefs) return;
    setDigestError(null);
    setDigestBusy(true);
    try {
      const saved = await saveDigestPreferences(true, channel);
      setDigestPrefs((current) => (current ? { ...current, ...saved } : current));
    } catch (err) {
      setDigestError(
        err instanceof ApiError ? err.message : "Não foi possível salvar a preferência de digest.",
      );
    } finally {
      setDigestBusy(false);
    }
  }

  async function toggleBlock(block: MyDayBlock, visible: boolean) {
    const next = new Set(hidden);
    if (visible) next.delete(block);
    else next.add(block);
    const list = Array.from(next);
    setData((current) => (current ? { ...current, preferences: { hiddenBlocks: list } } : current));
    try {
      await saveMyDayPreferences(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar sua preferência.");
      setData(await load());
    }
  }

  async function handleBriefing() {
    setBriefingBusy(true);
    try {
      await generateDailyBriefing();
      // O texto só existe quando a execução termina: o agregador consolida na leitura seguinte.
      const poll = window.setInterval(async () => {
        const overview = await load().catch(() => null);
        if (overview) setData(overview);
        if (!overview || overview.briefing.status !== "em_execucao") {
          window.clearInterval(poll);
          setBriefingBusy(false);
        }
      }, 3000);
    } catch (err) {
      setBriefingBusy(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível gerar o briefing.");
    }
  }

  async function decide(approvalId: string, itemId: string, decision: "aprovado" | "rejeitado") {
    try {
      await decideApprovalItem(approvalId, itemId, decision);
      setData(await load());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível registrar a decisão.");
    }
  }

  if (loading) return <SkeletonStack />;
  if (!data) {
    return <EmptyState title="Meu Dia indisponível" description={error ?? "Tente novamente."} />;
  }

  const { pending, commercial, focus, personalTargets, agenda, team, role, briefing } = data;
  const funnelTotal = commercial.pipelineOwned.funnel.reduce((sum, stage) => sum + stage.value, 0);
  const hasRealOrigins = commercial.originDistribution.some(
    (slice) => slice.key !== "sem_origem" && slice.value > 0,
  );
  const pendingCount =
    pending.approvals.length +
    pending.overdueTasks.length +
    pending.overdueClosings.length +
    pending.waitingCommunications.length +
    pending.ambiguousLeads.length;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-semibold text-text">Meu Dia</h1>
          <p className="font-sans text-[13px] text-text-soft">
            {new Date(data.generatedAt).toLocaleDateString("pt-BR", {
              weekday: "long",
              day: "2-digit",
              month: "long",
            })}
            {role.isManager ? " · visão de gestor" : " · visão de vendedor"}
          </p>
        </div>
        <Button variant="secondary" onClick={() => setCustomizing((current) => !current)}>
          {customizing ? "Fechar personalização" : "Personalizar blocos"}
        </Button>
      </header>

      {customizing ? (
        <PersonalizationPanel
          isManager={role.isManager}
          isVisible={isVisible}
          onToggleBlock={(block, visible) => void toggleBlock(block, visible)}
          digestPrefs={digestPrefs}
          digestBusy={digestBusy}
          digestError={digestError}
          onDigestToggle={(enabled) => void handleDigestToggle(enabled)}
          onDigestChannelChange={(channel) => void handleDigestChannelChange(channel)}
        />
      ) : null}

      {error ? <InlineError message={error} variant="banner" /> : null}

      <PendingSection
        pending={pending}
        pendingCount={pendingCount}
        navigate={navigate}
        onDecide={(approvalId, itemId, decision) => void decide(approvalId, itemId, decision)}
      />

      {isVisible("painel_comercial") ? (
        <CommercialPanelSection
          commercial={commercial}
          funnelTotal={funnelTotal}
          hasRealOrigins={hasRealOrigins}
        />
      ) : null}

      {isVisible("briefing") ? (
        <BriefingSection
          briefing={briefing}
          briefingBusy={briefingBusy}
          onGenerate={handleBriefing}
        />
      ) : null}

      {isVisible("foco") ? <FocusSection focus={focus} /> : null}

      {isVisible("metas_pessoais") ? (
        <PersonalTargetsSection personalTargets={personalTargets} />
      ) : null}

      {isVisible("agenda") ? <AgendaSection agenda={agenda} /> : null}

      {team && isVisible("equipe") ? <TeamSection team={team} /> : null}
    </div>
  );
}

function PendingList({
  title,
  items,
  onOpen,
}: {
  title: string;
  items: Array<{ id: string; label: string; detail: string }>;
  onOpen: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-page-bg px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-sans text-[11px] font-medium text-text-muted">{title}</h3>
        <span className="font-sans text-[11px] font-semibold text-text">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="font-sans text-[11px] text-text-muted">Nada pendente.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {items.slice(0, 4).map((item) => (
              <li key={item.id} className="flex flex-col">
                <span className="font-sans text-[12px] text-text">{item.label}</span>
                <span className="font-sans text-[10px] text-text-muted">{item.detail}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onOpen}
            className="self-start font-sans text-[11px] font-medium text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Ver todos
          </button>
        </>
      )}
    </div>
  );
}
