import { textoDaIA, textoDeFalha } from "../../shared/textoDaIA.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { dateOnlyToIsoBusinessNoon, isoToDateOnly } from "../tasks/format.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { formatCurrencyBRL } from "../../shared/currency.js";
import { mensagemGeracaoNaoConcluida } from "../../shared/rotulos.js";
import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  Input,
  SectionCard,
  SkeletonStack,
} from "./ui.js";
import {
  askAccountIntelligence,
  generateAccountIntelligence,
  getAccountIntelligencePanel,
  getAccountIntelligenceRun,
  type AccountFacts,
  type AccountGeneratedSections,
  type AccountHealthSeverity,
  type AccountIntelligencePanelDto,
  type RiskSeverity,
} from "../../api/account-intelligence.js";
import {
  listAccountObjections,
  updateAccountObjectionStatus,
  type AccountObjectionDto,
} from "../../api/account-objections.js";
import { ApiError } from "../../api/client.js";
import { createTask } from "../../api/tasks.js";
import type { CompanyDetailDto } from "../../api/companies.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatPercentFromRatio } from "../../shared/number.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/**
 * **Aba Inteligência da conta** — 13 recursos em 4 grupos (doc 14 §2 Fase 6, escopo 1; D14/D15).
 *
 * A regra que organiza a tela inteira: **o que o banco conta fica sempre visível e não custa
 * nada; o que a IA raciocina fica atrás de um botão e mostra quando foi gerado.** Por isso os
 * blocos determinísticos (saúde, riscos, o que mudou, whitespace, benchmark) aparecem mesmo
 * quando nunca houve geração de IA, e cada bloco gerado carrega a data e o modelo (princípio 6:
 * proveniência sempre).
 *
 * Abrir a conta **não** dispara geração — regerar custa dinheiro real e D16 manda a IA
 * sugerir, não agir. O cache velho aparece com o motivo ("entrou comunicação nova", "gerada há
 * 9 dias") e o botão ao lado.
 *
 * Fase 2.5 (doc 18 §2.5 item 1): a função do componente tinha complexidade cognitiva 63 (limite
 * 15) — inteira concentrada na árvore de ternários dos 14 cartões do `return`. Cada cartão virou
 * um subcomponente próprio abaixo (`ExecutiveSummaryCard`, `HealthScoreCard`, etc.); o `return`
 * do componente principal ficou só composição, sem ternário aninhado. Nenhuma marcação JSX
 * mudou — mesmo teste de baseline (`AccountIntelligencePanel.test.tsx`, escrito antes desta
 * decomposição) roda sem alterar nenhuma asserção.
 *
 * Item C3 do roadmap (Fase 1, decisão do dono 24/09/2026 — "Essas informações precisam estar
 * no perfil do cliente. Não adianta ter e não mostrar"): a busca + polling que este arquivo já
 * fazia virou o hook exportado `useAccountIntelligencePanelData` (abaixo), e os 3 cards que a
 * Visão geral precisa (`ShareOfWalletCard`, `PurchasingPowerCard`, `HealthScoreCard`) ganharam
 * `export`. `CompanyDetailPage.tsx` consome os dois para mostrar SOW/poder de compra/saúde na
 * Visão geral sem reimplementar a chamada a `getAccountIntelligencePanel`. Esta aba continua
 * exatamente como estava — nenhuma marcação JSX mudou.
 */

/**
 * Exportado para a Visão geral (item C3 do roadmap, Fase 1) montar o mesmo selo de saúde sem
 * recalcular a tradução severidade→tom.
 */
export const HEALTH_TONE: Record<
  AccountHealthSeverity,
  { badge: BadgeVariant; bar: string; label: string }
> = {
  saudavel: { badge: "success", bar: "bg-success", label: "Saudável" },
  atencao: { badge: "warning", bar: "bg-warning", label: "Atenção" },
  risco: { badge: "warning", bar: "bg-warning", label: "Risco" },
  critico: { badge: "danger", bar: "bg-danger", label: "Crítico" },
};

const RISK_TONE: Record<RiskSeverity, BadgeVariant> = {
  critico: "danger",
  alto: "danger",
  medio: "warning",
  baixo: "inactive",
};

const RISK_LABEL: Record<RiskSeverity, string> = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};

const SENTIMENT_LABEL: Record<string, string> = {
  positivo: "Positivo",
  neutro: "Neutro",
  negativo: "Negativo",
  sem_dado: "Sem dado",
};

/** Fase 7 do doc 14 — objeções REAIS (`account_objections`), fonte de proveniência por linha. */
const OBJECTION_SOURCE_LABEL: Record<string, string> = {
  reuniao: "Reunião",
  email: "E-mail",
  read_ai: "Read.ai",
  manual: "Manual",
};

const OBJECTION_STATUS_TONE: Record<string, BadgeVariant> = {
  aberta: "warning",
  resolvida: "success",
  descartada: "inactive",
};

const OBJECTION_STATUS_LABEL: Record<string, string> = {
  aberta: "Aberta",
  resolvida: "Resolvida",
  descartada: "Descartada",
};

/**
 * Prazo sugerido → data real. Fora do componente de propósito: `Date.now()` é impuro e o
 * `react-hooks/purity` (bug real corrigido na Fase 11 do doc 12) reclama de chamá-lo em código
 * que o React pode reexecutar durante o render.
 */
function dueDateFromNow(days: number): string {
  const alvo = new Date(Date.now() + Math.max(1, days) * 86_400_000).toISOString();
  // Só a data importa: grava a mesma marca de "prazo sem hora" do formulário de tarefa.
  return dateOnlyToIsoBusinessNoon(isoToDateOnly(alvo))!;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** Cartão padrão da aba — o título diz de onde o conteúdo vem, sempre. */
function Card({
  title,
  origin,
  action,
  children,
}: {
  title: string;
  origin: "banco" | "ia";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SectionCard headingLevel={3} bodyClassName="flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="type-card-title text-text">{title}</h3>
          <span
            className={`whitespace-nowrap rounded-full px-2 py-0.5 type-badge ${
              origin === "banco" ? "bg-mist text-text-soft" : "bg-accent/10 text-accent"
            }`}
          >
            {origin === "banco" ? "Calculado pelo sistema" : "Gerado por IA"}
          </span>
        </div>
        {action}
      </header>
      {children}
    </SectionCard>
  );
}

function ExecutiveSummaryCard({ sections }: { sections?: AccountGeneratedSections }) {
  return (
    <Card title="Sumário executivo" origin="ia">
      {sections?.executiveSummary ? (
        <p className="type-body leading-relaxed text-text">{sections.executiveSummary}</p>
      ) : (
        <p className="type-body text-text-muted">Nenhuma análise gerada ainda para esta conta.</p>
      )}
    </Card>
  );
}

/**
 * Exportado para a Visão geral (item C3 do roadmap, Fase 1) mostrar o mesmo card de SOW sem
 * duplicar a marcação nem a regra de "depende da análise de IA".
 */
/**
 * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — mesma regra de
 * `AccountIntelligenceService.deriveSowPercent` (backend, `account-intelligence.service.ts`):
 * o agente `inteligencia-conta` zera os QUATRO campos numéricos de `sowEstimate` quando não há
 * base real ("sem base, zeros e o porquê no rationale"); um SOW real de 0% só zera `percent`.
 * Duplicado aqui (não importado do backend — a web não importa `apps/api`) de propósito: é a
 * MESMA regra, não uma segunda definição independente que pudesse divergir sem aviso.
 */
function sowIsSemEstimativa(sow: {
  percent: number;
  potentialAnnual: number;
  currentAnnual: number;
  gap: number;
}): boolean {
  return sow.percent === 0 && sow.potentialAnnual === 0 && sow.currentAnnual === 0 && sow.gap === 0;
}

export function ShareOfWalletCard({ sections }: { sections?: AccountGeneratedSections }) {
  const sow = sections?.sowEstimate;
  return (
    <Card title="Share of Wallet" origin="ia">
      {sow && !sowIsSemEstimativa(sow) ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="type-kpi text-text">{Math.round(sow.percent)}%</span>
            <span className="font-sans type-aux text-text-muted">
              {formatCurrencyBRL(sow.currentAnnual)} de {formatCurrencyBRL(sow.potentialAnnual)}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-mist">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${Math.max(0, Math.min(100, sow.percent))}%` }}
            />
          </div>
          <p className="type-aux text-text-soft">
            Gap estimado: <strong>{formatCurrencyBRL(sow.gap)}</strong>
          </p>
          <p className="font-sans type-aux text-text-muted">{sow.rationale}</p>
        </div>
      ) : sow ? (
        // Obra F2 C4 — o sentinela "sem base" do agente: nunca mostrar "0%"/barra zerada como
        // se fosse uma estimativa real (decisão do dono C4-6, "nunca zero").
        <div className="flex flex-col gap-2">
          <p className="type-body text-text-muted">
            Sem estimativa (sem base suficiente para calcular).
          </p>
          <p className="font-sans type-aux text-text-muted">{sow.rationale}</p>
        </div>
      ) : (
        <p className="type-body text-text-muted">Depende da análise de IA.</p>
      )}
    </Card>
  );
}

function purchasingPowerBadge(level: "alto" | "medio" | "baixo"): BadgeVariant {
  if (level === "alto") return "success";
  if (level === "medio") return "warning";
  return "inactive";
}

function purchasingPowerLabel(level: "alto" | "medio" | "baixo"): string {
  if (level === "alto") return "Alto";
  if (level === "medio") return "Médio";
  return "Baixo";
}

function generateButtonLabel(running: boolean, hasGenerated: boolean): string {
  if (running) return "Gerando…";
  return hasGenerated ? "Atualizar análise" : "Gerar análise";
}

function cacheStatusLabel(hasGenerated: boolean): string {
  return hasGenerated ? "Análise de IA em cache" : "Análise de IA ainda não gerada";
}

/**
 * Exportado para a Visão geral (item C3 do roadmap, Fase 1) mostrar o mesmo card de poder de
 * compra sem duplicar a marcação nem a regra de "depende da análise de IA".
 */
export function PurchasingPowerCard({ sections }: { sections?: AccountGeneratedSections }) {
  return (
    <Card title="Poder de compra" origin="ia">
      {sections?.purchasingPower ? (
        <div className="flex flex-col gap-2">
          <Badge variant={purchasingPowerBadge(sections.purchasingPower.level)}>
            {purchasingPowerLabel(sections.purchasingPower.level)}
          </Badge>
          <p className="type-aux text-text-soft">{sections.purchasingPower.rationale}</p>
          <p className="font-sans type-aux text-text-muted">
            Base: {sections.purchasingPower.basedOn}
          </p>
        </div>
      ) : (
        <p className="type-body text-text-muted">Depende da análise de IA.</p>
      )}
    </Card>
  );
}

function InfluenceMapCard({ sections }: { sections?: AccountGeneratedSections }) {
  return (
    <Card title="Mapa de influência" origin="ia">
      {sections?.influenceMap && sections.influenceMap.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {sections.influenceMap.map((person) => (
            <li
              key={`${person.name}-${person.role ?? ""}`}
              className="flex flex-col gap-1 border-b border-border pb-2 last:border-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="type-body font-medium text-text">{person.name}</span>
                {person.role ? (
                  <span className="font-sans type-aux text-text-muted">{person.role}</span>
                ) : null}
                <Badge variant={purchasingPowerBadge(person.influenceLevel)}>
                  Influência {person.influenceLevel}
                </Badge>
                {person.stance ? (
                  <span className="rounded-full bg-mist px-2 py-0.5 type-badge text-text-soft">
                    {person.stance}
                  </span>
                ) : null}
              </div>
              <p className="font-sans type-aux text-text-muted">{textoDaIA(person.evidence)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body text-text-muted">
          {sections
            ? "Nenhum contato mapeado nesta conta — a análise não inventa decisor."
            : "Depende da análise de IA."}
        </p>
      )}
    </Card>
  );
}

/**
 * Exportado para a Visão geral (item C3 do roadmap, Fase 1) mostrar o mesmo card de saúde da
 * conta — `facts.health` não depende de IA, sempre tem conteúdo real.
 */
export function HealthScoreCard({
  facts,
  tone,
}: {
  facts: AccountFacts;
  tone: { badge: BadgeVariant; bar: string; label: string };
}) {
  return (
    <Card title="Health score da conta" origin="banco">
      <div className="flex items-center gap-4">
        <div className="flex flex-col items-center">
          <span className="type-kpi text-text">{facts.health.score}</span>
          <span className="font-sans type-aux text-text-muted">de 100</span>
        </div>
        <div className="flex flex-1 flex-col gap-2">
          <Badge variant={tone.badge}>{tone.label}</Badge>
          <div className="h-2 w-full overflow-hidden rounded-full bg-mist">
            <div
              className={`h-full rounded-full ${tone.bar}`}
              style={{ width: `${facts.health.score}%` }}
            />
          </div>
        </div>
      </div>
      {facts.health.factors.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {facts.health.factors.map((factor) => (
            <li key={factor.key} className="flex items-start justify-between gap-3">
              <span className="type-aux text-text-soft">{textoDaIA(factor.label)}</span>
              <span className="shrink-0 type-body font-medium text-danger">−{factor.impact}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body text-text-muted">
          Nenhum fator negativo encontrado. Isso não é um elogio à conta — é ausência de sinal ruim.
        </p>
      )}
    </Card>
  );
}

function RisksCard({ facts }: { facts: AccountFacts }) {
  return (
    <Card title="Riscos e alertas" origin="banco">
      {facts.risks.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {facts.risks.slice(0, 8).map((risk, index) => (
            <li
              key={`${risk.key}-${risk.entityId ?? index}`}
              className="flex flex-col gap-1 border-b border-border pb-2 last:border-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={RISK_TONE[risk.severity]}>{RISK_LABEL[risk.severity]}</Badge>
                <span className="type-body font-medium text-text">{textoDaIA(risk.label)}</span>
              </div>
              <p className="font-sans type-aux text-text-muted">{risk.detail}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body text-text-muted">Nenhum risco detectado nesta conta.</p>
      )}
    </Card>
  );
}

function NextBestActionsCard({
  sections,
  onCreateTask,
}: {
  sections?: AccountGeneratedSections;
  onCreateTask: (title: string, why: string, dueInDays: number) => void;
}) {
  // CRM-AUD2: criar tarefa a partir da sugestão exige `business.write`.
  const podeEscrever = usePodeEscrever();
  return (
    <Card title="Próximas melhores ações" origin="ia">
      {sections?.nextBestActions && sections.nextBestActions.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {sections.nextBestActions.map((action) => (
            <li
              key={action.title}
              className="flex flex-col gap-1.5 border-b border-border pb-3 last:border-0 last:pb-0"
            >
              <span className="type-body font-medium text-text">{action.title}</span>
              <p className="font-sans type-aux text-text-muted">{action.why}</p>
              {podeEscrever ? (
                <Button
                  variant="secondary"
                  onClick={() => onCreateTask(action.title, action.why, action.suggestedDueInDays)}
                >
                  Criar tarefa ({action.suggestedDueInDays}d)
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body text-text-muted">Nenhuma ação sugerida.</p>
      )}
    </Card>
  );
}

function DigestCard({ facts }: { facts: AccountFacts }) {
  return (
    <Card title="O que mudou desde sua última visita" origin="banco">
      {facts.digest.isFirstVisit ? (
        <p className="type-body text-text-muted">
          Primeira visita registrada nesta conta — não há marco anterior para comparar.
        </p>
      ) : facts.digest.entries.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {facts.digest.entries.map((entry, index) => (
            <li key={`${entry.kind}-${entry.entityId ?? index}`} className="flex flex-col">
              <span className="type-body text-text">{entry.label}</span>
              <span className="font-sans type-aux text-text-muted">
                {formatDateTime(entry.occurredAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body text-text-muted">
          Nada mudou desde {formatDateTime(facts.digest.since)}.
        </p>
      )}
    </Card>
  );
}

function MeetingBriefingCard({ sections }: { sections: AccountGeneratedSections }) {
  return (
    <Card title="Briefing pré-reunião" origin="ia">
      {sections.meetingBriefing ? (
        <div className="flex flex-col gap-2">
          <BriefingList label="Pauta" items={sections.meetingBriefing.agenda} />
          <BriefingList label="Perguntas" items={sections.meetingBriefing.questions} />
          <BriefingList label="Atenção" items={sections.meetingBriefing.watchOuts} />
        </div>
      ) : (
        <p className="type-body text-text-muted">Sem briefing nesta análise.</p>
      )}
    </Card>
  );
}

function conversationSentimentBadge(sentiment: string): BadgeVariant {
  if (sentiment === "positivo") return "success";
  if (sentiment === "negativo") return "danger";
  return "inactive";
}

function ConversationCard({ sections }: { sections: AccountGeneratedSections }) {
  return (
    <Card title="Temas, objeções e sentimento" origin="ia">
      {sections?.conversation ? (
        <div className="flex flex-col gap-2">
          <Badge variant={conversationSentimentBadge(sections.conversation.sentiment)}>
            {SENTIMENT_LABEL[sections.conversation.sentiment] ?? sections.conversation.sentiment}
          </Badge>
          <BriefingList label="Temas" items={sections.conversation.topics} />
          <BriefingList label="Objeções" items={sections.conversation.objections} />
          <p className="font-sans type-aux text-text-muted">
            {sections.conversation.sentimentEvidence}
          </p>
        </div>
      ) : (
        <p className="type-body text-text-muted">Sem conversa registrada.</p>
      )}
    </Card>
  );
}

function ObjectionsCard({
  objections,
  objectionsError,
  objectionBusyId,
  onStatusChange,
}: {
  objections: AccountObjectionDto[];
  objectionsError: string | null;
  objectionBusyId: string | null;
  onStatusChange: (objectionId: string, status: "resolvida" | "descartada") => void;
}) {
  // CRM-AUD2: resolver/descartar objeção exige `business.write`.
  const podeEscrever = usePodeEscrever();
  return (
    <Card title="Objeções registradas" origin="banco">
      {objectionsError ? <InlineError message={objectionsError} className="type-aux" /> : null}
      {objections.length === 0 ? (
        <p className="type-body text-text-muted">
          Nenhuma objeção registrada ainda — aparecem aqui quando uma reunião, e-mail ou pessoa
          registra uma de verdade.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {objections.map((objection) => (
            <li
              key={objection.id}
              className="flex flex-col gap-1 rounded-lg border border-border bg-page-bg px-3 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="type-body text-text">{textoDaIA(objection.text)}</p>
                <Badge variant={OBJECTION_STATUS_TONE[objection.status] ?? "inactive"}>
                  {OBJECTION_STATUS_LABEL[objection.status] ?? objection.status}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-sans type-aux text-text-muted">
                  {OBJECTION_SOURCE_LABEL[objection.sourceType] ?? objection.sourceType} ·{" "}
                  {formatDateTime(objection.createdAt)}
                </span>
                {podeEscrever && objection.status === "aberta" ? (
                  <div className="flex gap-1.5">
                    <Button
                      variant="secondary"
                      className="h-6 px-2 type-aux"
                      disabled={objectionBusyId === objection.id}
                      onClick={() => onStatusChange(objection.id, "resolvida")}
                    >
                      Resolvida
                    </Button>
                    <Button
                      variant="secondary"
                      className="h-6 px-2 type-aux"
                      disabled={objectionBusyId === objection.id}
                      onClick={() => onStatusChange(objection.id, "descartada")}
                    >
                      Descartar
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AskCard({
  question,
  onQuestionChange,
  asking,
  onSubmit,
  answer,
}: {
  question: string;
  onQuestionChange: (value: string) => void;
  asking: boolean;
  onSubmit: (event: React.FormEvent) => void;
  answer: { text: string; evidence: string | null } | null;
}) {
  const custo = useCustoDeIa("agente:inteligencia-conta");
  return (
    <Card title="Perguntar sobre esta conta" origin="ia">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          if (custo.bloqueado) event.preventDefault();
          else onSubmit(event);
        }}
      >
        <Input
          id="account-question"
          value={question}
          onChange={(event) => onQuestionChange(event.target.value)}
          placeholder="Ex.: qual foi o último assunto tratado com o decisor?"
          className="flex-1"
        />
        <Button type="submit" disabled={asking || question.trim().length < 3 || custo.bloqueado}>
          {asking ? "Consultando…" : "Perguntar"}
        </Button>
      </form>
      <AvisoDeCustoDeIa custo={custo} />
      <p className="font-sans type-aux text-text-muted">
        O escopo é travado nesta conta: o agente só consegue ler dados desta empresa.
      </p>
      {answer ? (
        <div className="flex flex-col gap-1 rounded-lg border border-border bg-page-bg px-3 py-2.5">
          <p className="type-body text-text">{textoDaIA(answer.text)}</p>
          {answer.evidence ? (
            <p className="font-sans type-aux text-text-muted">
              Evidência: {textoDaIA(answer.evidence)}
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function WhitespaceCard({ facts }: { facts: AccountFacts }) {
  return (
    <Card title="Whitespace de cross-sell" origin="banco">
      {!facts.whitespace.available ? (
        <p className="type-body text-text-muted">{facts.whitespace.unavailableReason}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="font-sans type-aux text-text-muted">
            Já compra:{" "}
            {facts.whitespace.purchased.map((item) => item.name).join(", ") || "nada registrado"}
          </p>
          {facts.whitespace.whitespace.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {facts.whitespace.whitespace.slice(0, 6).map((product) => (
                <li key={product.id} className="flex items-center justify-between gap-2">
                  <span className="type-body text-text">{product.name}</span>
                  <span className="font-sans type-aux text-text-muted">
                    {product.adoptedByAccounts} outra(s) conta(s)
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="type-body text-text-muted">
              Esta conta já tem (ou já recebeu proposta de) todo o catálogo ativo.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function BenchmarkCard({ facts }: { facts: AccountFacts }) {
  return (
    <Card title="Comparação com contas similares" origin="banco">
      {facts.benchmark.peerCount < 3 ? (
        <p className="type-body text-text-muted">
          Apenas {facts.benchmark.peerCount} conta(s) comparável(is) em {facts.benchmark.criteria} —
          amostra insuficiente para comparar.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="font-sans type-aux text-text-muted">
            {facts.benchmark.peerCount} contas em {facts.benchmark.criteria}
          </p>
          <ul className="flex flex-col gap-1.5">
            {facts.benchmark.metrics.map((metric) => (
              <li key={metric.key} className="flex items-center justify-between gap-3">
                <span className="type-aux text-text-soft">{metric.label}</span>
                <span className="type-body text-text">
                  {metric.accountValue ?? "—"}{" "}
                  <span className="text-text-muted">(mediana {metric.peerMedian ?? "—"})</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

export interface AccountIntelligencePanelData {
  panel: AccountIntelligencePanelDto | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  handleGenerate: () => Promise<void>;
  pollRun: (
    runId: string,
    onFinish: (run: Awaited<ReturnType<typeof getAccountIntelligenceRun>>) => void,
  ) => void;
  setError: (value: string | null) => void;
  setNotice: (value: string | null) => void;
}

/**
 * Busca + polling do painel de inteligência da conta — extraído do corpo de
 * `AccountIntelligencePanel` (item C3 do roadmap, Fase 1) para ser o ÚNICO ponto que chama
 * `getAccountIntelligencePanel`. A Visão geral (`CompanyDetailPage.tsx`) mostra os mesmos 3
 * cards (`ShareOfWalletCard`, `PurchasingPowerCard`, `HealthScoreCard`) chamando este MESMO
 * hook, em vez de reimplementar a regra de quando buscar/repetir polling — duas implementações
 * do mesmo contrato é o padrão de defeito já visto neste produto (`WEB_ORIGIN` como URL única,
 * registrado em memória do lead). Cada chamador monta sua própria instância (React não
 * compartilha estado entre hooks) — a Visão geral e a aba Inteligência nunca ficam montadas ao
 * mesmo tempo (Radix Tabs desmonta o conteúdo da aba inativa), então para qualquer tela aberta
 * existe só UMA chamada em voo por vez, nunca duas correndo juntas pela mesma instância.
 */
export function useAccountIntelligencePanelData(companyId: string): AccountIntelligencePanelData {
  const [panel, setPanel] = useState<AccountIntelligencePanelDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    const data = await getAccountIntelligencePanel(companyId);
    setPanel(data);
    return data;
  }, [companyId]);

  const pollRun = useCallback(
    (
      runId: string,
      onFinish: (run: Awaited<ReturnType<typeof getAccountIntelligenceRun>>) => void,
    ) => {
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        const run = await getAccountIntelligenceRun(companyId, runId).catch(() => null);
        if (!run || run.status === "em_execucao") return;
        if (pollRef.current) window.clearInterval(pollRef.current);
        pollRef.current = null;
        onFinish(run);
      }, 2000);
    },
    [companyId],
  );

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` (mesmo padrão
   * documentado para `TodayPage.tsx`) — este efeito não é um "buscar ao montar" simples: se a
   * análise carregada já está `em_execucao` (disparada pelo servidor), ele CONTINUA um
   * polling em cima do mesmo `load()`, com um `error` compartilhado com `handleGenerate`/
   * `handleAsk` e um `finally` que zera `loading` independente do resultado do poll. Migrar
   * exigiria um mecanismo de encadeamento efeito→poll que o hook genérico não oferece.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `load()` encadeia num poll condicional, não um fetch simples de `useAsyncData`.
    void load()
      .then((panel) => {
        /**
         * **Achado real do e2e desta fase**: a análise de uma conta ESTRATÉGICA é disparada pelo
         * SERVIDOR (transição `is_strategic` false→true), não por este componente — e a versão
         * anterior só acompanhava a execução que ela mesma tinha disparado. Resultado: quem
         * abria a aba encontrava a execução em andamento, nada consolidava o cache, e a análise
         * paga nunca aparecia até alguém clicar em "Atualizar". Ao carregar, se há execução em
         * andamento, o polling retoma de onde estiver.
         */
        if (panel.run?.status === "em_execucao") {
          pollRun(panel.run.id, async (run) => {
            if (run && run.status !== "concluido") {
              setError(textoDeFalha(run.errorMessage, mensagemGeracaoNaoConcluida(run.status)));
            }
            await load();
          });
        } else if (panel.run?.status === "abandonada") {
          /**
           * Execução presa em `em_execucao` além da janela de abandono (backend,
           * `AccountIntelligenceService.projectRunStatus`) — o worker morreu no meio e nunca vai
           * terminar. Sem isto o botão ficava desabilitado em "Gerando…" para sempre; a tela
           * devolve o botão ao estado de disparo (nenhum poll é iniciado, `running` só olha
           * `"em_execucao"`) e avisa que a execução anterior não terminou.
           */
          setNotice(
            "A geração anterior desta análise não terminou. Clique em Gerar para tentar de novo.",
          );
        }
      })
      .catch((err) => setError(mensagemDeCarregamento(err, "a inteligência da conta")))
      .finally(() => setLoading(false));
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
    // `pollRun` é estável (usa apenas refs e o id da empresa, que já está nas dependências).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function handleGenerate() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await generateAccountIntelligence(companyId);
      await load();
      pollRun(result.runId, async (run) => {
        setBusy(false);
        if (run && run.status !== "concluido") {
          setError(textoDeFalha(run.errorMessage, mensagemGeracaoNaoConcluida(run?.status)));
        }
        await load();
      });
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof ApiError ? err.message : "Não foi possível gerar a análise desta conta.",
      );
    }
  }

  return { panel, loading, busy, error, notice, handleGenerate, pollRun, setError, setNotice };
}

/** Estado da análise e o botão que custa; sem o alcance da conta inteira, só a explicação. */
function AnalysisHeader({
  unavailable,
  generated,
  cache,
  running,
  onGenerate,
}: {
  unavailable: string | null;
  generated: AccountIntelligencePanelDto["generated"];
  cache: AccountIntelligencePanelDto["cache"];
  running: boolean;
  onGenerate: () => void;
}) {
  const custo = useCustoDeIa("agente:inteligencia-conta");
  if (unavailable) {
    return (
      <SectionCard bodyClassName="flex flex-col gap-1">
        <span className="type-card-title text-text">Análise de IA</span>
        <span className="font-sans type-aux text-text-muted">{unavailable}</span>
      </SectionCard>
    );
  }
  return (
    <SectionCard bodyClassName="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-col gap-1">
        <span className="type-card-title text-text">{cacheStatusLabel(Boolean(generated))}</span>
        <span className="font-sans type-aux text-text-muted">
          {generated
            ? describeGeneration(generated)
            : "Os números abaixo são calculados pelo sistema e não dependem de IA."}
        </span>
        {cache.isStale && cache.staleLabel ? (
          <span className="font-sans type-aux text-warning">{cache.staleLabel}</span>
        ) : null}
      </div>
      <div className="flex max-w-md flex-col items-start gap-1">
        <ComEscrita>
          <Button onClick={onGenerate} disabled={running || custo.bloqueado}>
            {generateButtonLabel(running, Boolean(generated))}
          </Button>
        </ComEscrita>
        <AvisoDeCustoDeIa custo={custo} />
      </div>
    </SectionCard>
  );
}

export function AccountIntelligencePanel({ company }: { company: CompanyDetailDto }) {
  const criar = useChaveDeCriacao();
  const { panel, loading, busy, error, notice, handleGenerate, pollRun, setError, setNotice } =
    useAccountIntelligencePanelData(company.id);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; evidence: string | null } | null>(null);
  const [asking, setAsking] = useState(false);

  // Fase 7 do doc 14 — objeções REAIS da conta, independentes do ciclo de geração de IA (não
  // custam nada, vêm de `account_objections`, carregadas junto com o resto da aba).
  const [objectionBusyId, setObjectionBusyId] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect(() => void loadObjections(), [...])`
   * para `useAsyncData` (`shared/useAsyncData.ts`) — caso puro de "buscar ao montar". A lista
   * exibida (`objections`) continua em `useState` própria porque `handleObjectionStatus`
   * precisa de atualização otimista local (marcar resolvida/descartada sem esperar um novo
   * fetch) — `useAsyncData` não expõe um setter, só `refetch`. Sincroniza com o padrão já
   * usado em `useCommunicationsQueue.ts`: ajuste de estado durante o RENDER (não dentro de um
   * efeito) quando a referência de `data` muda de verdade.
   */
  const objectionsQuery = useAsyncData<AccountObjectionDto[]>(async () => {
    try {
      return await listAccountObjections(company.id);
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "as objeções reais"), { cause: err });
    }
  }, [company.id]);
  const [objections, setObjections] = useState<AccountObjectionDto[]>([]);
  const [prevObjectionsData, setPrevObjectionsData] = useState(objectionsQuery.data);
  if (objectionsQuery.data !== prevObjectionsData) {
    setPrevObjectionsData(objectionsQuery.data);
    setObjections(objectionsQuery.data ?? []);
  }
  const [objectionsError, setObjectionsError] = useState<string | null>(null);
  const [prevObjectionsQueryError, setPrevObjectionsQueryError] = useState(objectionsQuery.error);
  if (objectionsQuery.error !== prevObjectionsQueryError) {
    setPrevObjectionsQueryError(objectionsQuery.error);
    setObjectionsError(objectionsQuery.error?.message ?? null);
  }

  async function handleObjectionStatus(objectionId: string, status: "resolvida" | "descartada") {
    setObjectionBusyId(objectionId);
    setObjectionsError(null);
    try {
      const updated = await updateAccountObjectionStatus(objectionId, status);
      setObjections((current) => current.map((o) => (o.id === updated.id ? updated : o)));
    } catch (err) {
      setObjectionsError(
        err instanceof ApiError ? err.message : "Não foi possível atualizar a objeção.",
      );
    } finally {
      setObjectionBusyId(null);
    }
  }

  async function handleAsk(event: React.FormEvent) {
    event.preventDefault();
    if (question.trim().length < 3) return;
    setAsking(true);
    setAnswer(null);
    setError(null);
    try {
      const { runId } = await askAccountIntelligence(company.id, question.trim());
      pollRun(runId, (run) => {
        setAsking(false);
        if (run?.status === "concluido") {
          setAnswer({
            text: run.output?.answer ?? run.output?.summary ?? "Sem resposta.",
            evidence: run.evidence,
          });
        } else {
          setError(textoDeFalha(run?.errorMessage, "A pergunta não pôde ser respondida."));
        }
      });
    } catch (err) {
      setAsking(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a pergunta.");
    }
  }

  async function handleCreateTask(title: string, why: string, dueInDays: number) {
    setNotice(null);
    try {
      const dueAt = dueDateFromNow(dueInDays);
      await criar((chave) =>
        createTask(
          {
            title,
            description: `Sugerido pela Inteligência de conta: ${why}`,
            companyId: company.id,
            dueAt,
            origin: "ia",
          },
          chave,
        ),
      );
      setNotice(`Tarefa criada: ${title}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a tarefa.");
    }
  }

  if (loading) return <SkeletonStack />;
  if (!panel) {
    return (
      <EmptyState
        title="Inteligência indisponível"
        description={error ?? "Não foi possível carregar os dados desta conta."}
      />
    );
  }

  const { facts, generated, cache, run } = panel;
  const tone = HEALTH_TONE[facts.health.severity];
  const sections = generated?.sections;
  const running = busy || run?.status === "em_execucao";
  const aiUnavailable = panel.aiUnavailableReason ?? null;

  return (
    <div className="flex flex-col gap-4">
      {/* ─────────────────────────── cabeçalho: estado do cache e o botão que custa ───────── */}
      <AnalysisHeader
        unavailable={aiUnavailable}
        generated={generated}
        cache={cache}
        running={running}
        onGenerate={handleGenerate}
      />

      {notice ? (
        <p className="rounded-lg border border-border bg-warning-bg px-4 py-2.5 type-body text-text">
          {notice}
        </p>
      ) : null}
      {error ? <InlineError message={error} variant="banner" /> : null}

      {/*
        Sem análise gerada, os cartões de IA viravam seis caixas repetindo "Depende da análise
        de IA" ANTES do único conteúdo real da tela (saúde, riscos, o que mudou). Um cartão só,
        dizendo o que a geração acrescenta, é mais honesto e devolve a tela ao que ela tem.
      */}
      {!sections && !aiUnavailable ? (
        <SectionCard
          title="O que a análise de IA acrescenta"
          headingLevel={3}
          bodyClassName="flex flex-col gap-2"
        >
          <p className="type-body text-text-soft">
            Sumário executivo, Share of Wallet estruturado, poder de compra justificado, mapa de
            influência, próximas melhores ações executáveis, briefing pré-reunião e temas, objeções
            e sentimento das conversas reais desta conta.
          </p>
          <p className="font-sans type-aux text-text-muted">
            Gerar custa uma chamada ao provedor de IA. Os blocos abaixo são calculados pelo sistema
            e continuam disponíveis sem custo nenhum.
          </p>
        </SectionCard>
      ) : null}

      {/* ─────────────────────────── GRUPO 1 — base ──────────────────────────────────────── */}
      <div className={sections ? "grid grid-cols-1 gap-4 lg:grid-cols-2" : "hidden"}>
        <ExecutiveSummaryCard sections={sections} />
        <ShareOfWalletCard sections={sections} />
        <PurchasingPowerCard sections={sections} />
        <InfluenceMapCard sections={sections} />
      </div>

      {/* ─────────────────────────── GRUPO 2 — saúde e risco ─────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <HealthScoreCard facts={facts} tone={tone} />
        <RisksCard facts={facts} />
      </div>

      {/* ─────────────────────────── GRUPO 3 — ação e contexto ───────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sections ? (
          <NextBestActionsCard sections={sections} onCreateTask={handleCreateTask} />
        ) : null}
        <DigestCard facts={facts} />
        {sections ? <MeetingBriefingCard sections={sections} /> : null}
      </div>

      {/* ─────────────────────────── GRUPO 4 — conversa e comparação ─────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {sections ? <ConversationCard sections={sections} /> : null}
        <ObjectionsCard
          objections={objections}
          objectionsError={objectionsError}
          objectionBusyId={objectionBusyId}
          onStatusChange={handleObjectionStatus}
        />
        {aiUnavailable ? null : (
          <ComEscrita>
            <AskCard
              question={question}
              onQuestionChange={setQuestion}
              asking={asking}
              onSubmit={handleAsk}
              answer={answer}
            />
          </ComEscrita>
        )}
        <WhitespaceCard facts={facts} />
        <BenchmarkCard facts={facts} />
      </div>

      {generated?.evidence ? (
        <p className="rounded-lg border border-border bg-page-bg px-4 py-2.5 font-sans type-aux text-text-muted">
          Evidência da análise: {textoDaIA(generated.evidence)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Linha de proveniência da análise — montada fora do JSX para não aninhar templates. Exportada
 * para a Visão geral (item C3 do roadmap, Fase 1) mostrar a mesma confiança/data/modelo.
 */
export function describeGeneration(
  generated: NonNullable<AccountIntelligencePanelDto["generated"]>,
): string {
  const parts = [`Gerada em ${formatDateTime(generated.generatedAt)}`];
  if (generated.model) parts.push(`modelo ${generated.model}`);
  if (generated.confidence !== null) {
    parts.push(`confiança ${formatPercentFromRatio(generated.confidence)}`);
  }
  return parts.join(" · ");
}

function BriefingList({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="type-eyebrow text-text-muted">{label}</span>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => (
          <li key={item} className="type-body text-text-soft">
            • {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
