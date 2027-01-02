import { Aniversarios } from "./Aniversarios.js";
import { FunilPorEtapa } from "../../shared/FunilPorEtapa.js";
import { useContext } from "react";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import { textoDaIA, textoDeFalha } from "../../shared/textoDaIA.js";
import { avisoDeEscopoProprio } from "../../shell/escopoProprio.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { formatarTotaisPorMoeda } from "../../shared/currency.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { RestrictedMarkdownInline } from "../../shared/RestrictedMarkdown.js";
import {
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CalendarX,
  Clock,
  FileCheck,
  FileText,
  Filter,
  ListTodo,
  MessageSquare,
  PieChart,
  RefreshCw,
  Sparkles,
  Tag,
  Target,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, type NavigateFn } from "@tanstack/react-router";
import {
  Badge,
  type BadgeVariant,
  Button,
  Checkbox,
  CompactEmptyState,
  computeTodayGridSpans,
  DistributionPieChart,
  EmptyState,
  KpiCard,
  KpiRow,
  MeterTile,
  PAGE_FRAME,
  SectionCard,
  SkeletonStack,
} from "./ui.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import {
  generateDailyBriefing,
  getDigestPreferences,
  saveDigestPreferences,
  saveMyDayPreferences,
  type DigestChannel,
  type DigestPreferencesDto,
  type MyDayBlock,
  type TodayBlockKey,
  type TodayOverviewDto,
} from "../../api/today.js";
import { ApiError } from "../../api/client.js";
import { temCapacidade, useUsuarioDaSessao } from "../../shell/useSession.js";
import { CreateSalesTargetDialog } from "../../shared/CreateSalesTargetDialog.js";
import {
  formatEventDateShort,
  formatEventTime,
  semDataIso,
  formatDateOnly,
} from "../../shared/datetime.js";
import {
  formatCount,
  formatPercentFromPoints,
  formatPercentFromRatio,
  formatScoreInline,
} from "../../shared/number.js";
import { formatCurrencyBRL, formatDeltaPct, formatDeltaPts } from "./format.js";
import { PendingOwnerList } from "./PendingOwnerList.js";
import { buscarMeuDia } from "./preCarga.js";

/**
 * **Meu Dia — o centro de operação** (doc 14 §2 Fase 6, escopo 2; D17), reconstruído sobre a
 * fundação de interface na **Fase 1 do doc 19** (Reinventário).
 *
 * A tela era um mostruário de indicadores: 7 requisições independentes, aprovações só da
 * categoria `ia`, e o mesmo conteúdo para vendedor e gestor. O doc 14 resolveu isso — ela
 * responde à pergunta que o usuário faz ao abrir o CRM de manhã (*o que exige a minha decisão
 * hoje?*) com **uma** requisição (`GET /today/overview`).
 *
 * **Layout fixo, blocos opcionais** (D17): a posição de cada bloco é a mesma para todo mundo;
 * o que muda é quais estão ligados, salvo por usuário. "Central de pendências" não é
 * desligável — é a razão de a tela existir.
 *
 * O que a Fase 1 do doc 19 mudou, e por quê:
 *
 * 1. **Anatomia única na faixa de KPI.** Os quatro indicadores do painel comercial eram três
 *    `StatTile` + um `MeterTile`, e o quarto ("Cobertura de stakeholders") invertia rótulo e
 *    valor em relação aos outros três. Agora são quatro `KpiCard` na mesma `KpiRow`: rótulo →
 *    valor (+ escala) → variação → legenda, sempre. `MeterTile` continua existindo, mas em
 *    "Minhas metas", onde a barra de progresso É a informação — não na faixa, onde ela era
 *    apenas uma quarta anatomia.
 * 2. **Escala explícita em todo score.** `formatScore`/`formatScoreInline` respondem ao "48 de
 *    quanto" do inventário: o health score de conta aparecia como um `48` solto.
 * 3. **Todo estado vazio tem AÇÃO.** "Você ainda não criou nenhuma meta pessoal" era uma frase
 *    solta num canto; agora é um `EmptyState` com o botão que cria a meta ali mesmo,
 *    reaproveitando o diálogo real de `/app/reports` (extraído para `shared/`, uma
 *    implementação só). A exceção é deliberada e está anotada em `PendingList`.
 * 4. **Cada bloco carrega e falha sozinho** (entregável 5; achado A06 do §3 do doc 19). O
 *    agregador continua sendo UMA requisição, como a Fase 6 do doc 14 decidiu — o que mudou é
 *    que a falha deixou de ser da resposta e passou a ser do bloco: `blockErrors` traz uma
 *    mensagem por bloco, e o bloco que falhou mostra o próprio erro enquanto os outros seguem
 *    com dado real. Antes, o 500 do cálculo de saúde de conta apagava aprovações, pipeline,
 *    agenda e equipe de uma vez.
 * 5. **Formatadores únicos.** Percentual pela função com a UNIDADE no nome
 *    (`formatPercentFromPoints` para 0–100, `formatPercentFromRatio` para 0–1 — trocar as duas
 *    dá 100× de erro), e data/hora pelos helpers ancorados em América/São Paulo, no lugar das
 *    chamadas locais a `toLocaleDateString`/`toLocaleTimeString` que caíam no fuso do
 *    navegador.
 *
 * Fase 2 (doc 18 §2 item 2): componente decomposto (orquestrador + um subcomponente por bloco).
 * A decomposição segue os limites dos comentários `BLOCO N` do JSX original e é provada por
 * `TodayPage.test.tsx`.
 */

const BLOCK_LABELS: Record<MyDayBlock, string> = {
  pendencias: "Central de pendências",
  contas_sem_dono: "Contas sem responsável",
  painel_comercial: "Painel comercial",
  briefing: "Briefing do dia",
  foco: "Foco e contas em risco",
  metas_pessoais: "Minhas metas",
  agenda: "Agenda e tarefas",
  equipe: "Equipe",
};

const OPTIONAL_BLOCKS: MyDayBlock[] = [
  "contas_sem_dono",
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

/**
 * Cor de alerta movida do valor para o motivo (feedback F1, 3a rodada): no print so o aviso
 * ("24 dias sem contato") e vermelho, o valor da oportunidade fica neutro. `inactive` vira
 * `text-text-muted` em vez de `text-inactive` — severidade baixa nao e alerta nenhum, e texto
 * comum.
 */
const SEVERITY_TEXT_CLASS: Record<BadgeVariant, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  inactive: "text-text-muted",
};

const TARGET_BADGE: Record<string, BadgeVariant> = {
  atingida: "success",
  no_caminho: "success",
  em_risco: "danger",
  sem_dado: "inactive",
  nao_iniciada: "inactive",
};

const TARGET_LABEL: Record<string, string> = {
  atingida: "Atingida",
  no_caminho: "No caminho",
  em_risco: "Em risco",
  sem_dado: "Sem dado",
  nao_iniciada: "Não iniciada",
};

/**
 * Largura mínima para o valor no `Badge`, para a coluna não dançar entre linhas.
 *
 * `formatCurrencyBRL` abrevia acima de mil e não abrevia abaixo (decisão consciente registrada
 * no §5.0.5 do doc 19): `"R$ 0,00"` e `"R$ 540mil"` aparecem na mesma lista, com larguras bem
 * diferentes. Fixar o piso e usar `tabular-nums` mantém a borda direita dos badges alinhada.
 */
const VALUE_BADGE = "min-w-[92px] justify-center tabular-nums";

/** Valor da oportunidade de foco, neutro (feedback F1, 3a rodada): a severidade passou para o
 * motivo (`SEVERITY_TEXT_CLASS`) — o valor em si nao e o alerta. */
const OPPORTUNITY_VALUE_CLASS =
  "min-w-[92px] shrink-0 text-right type-body font-mono tabular-nums text-text";

/** Cada coluna de "Foco e contas em risco" mostra no maximo 3 itens (feedback F1, 2a rodada,
 * como no print); havendo mais, o link do cabecalho mostra o total — o dado nao se perde, fica
 * a um clique (`/app/opportunities` ou `/app/companies`). */
const FOCUS_LIST_LIMIT = 3;

/**
 * Um estado vazio **afirma** ausência ("nenhum snapshot registrado", "nenhuma oportunidade
 * aberta"). Quando a leitura do bloco falhou, essa afirmação é falsa: ninguém sabe o que
 * existe do outro lado. Nesse caso o banner de erro do bloco fala sozinho.
 *
 * Achado da própria prova de resiliência da Fase 1: com a falha injetada em
 * `readAccountsAtRisk`, o bloco mostrava o erro E, ao lado, "Nenhum snapshot de saúde
 * registrado" — duas mensagens contraditórias no mesmo espaço.
 */
function canAssertEmpty(
  blockErrors: TodayOverviewDto["blockErrors"],
  block: TodayBlockKey,
): boolean {
  return !blockErrors[block];
}

/** Estado vazio dentro de uma coluna estreita — mesma anatomia, moldura menor. */
const EMPTY_INLINE = "px-3.5 py-4";

/**
 * Progresso de meta respeitando a UNIDADE da métrica: "0 de 1.500.000" sem moeda, ao lado de
 * um rótulo que diz "Receita ganha", é o tipo de número que o leitor tem de adivinhar.
 */
function formatTargetProgress(actual: number, target: number, unit: string): string {
  if (unit === "BRL" || unit === "moeda") {
    return `${formatCurrencyBRL(actual)} de ${formatCurrencyBRL(target)}`;
  }
  const suffix = unit && unit !== "count" ? ` ${unit}` : "";
  return `${formatCount(actual)} de ${formatCount(target)}${suffix}`;
}

/**
 * Cor e rótulo do indicador de saúde de conta — mesma faixa de `assessAccountHealth()`
 * (`apps/api/.../account-intelligence/account-health.ts`): score >= 80 saudável, >= 60
 * atenção, >= 40 risco, abaixo disso crítico. Vistoria de UI, A-03 (29/09/2026): o indicador
 * antes usava o SINAL da variação do dia (`accountDeltaVariant`, removida aqui) — uma conta
 * de score 47 com uma leve alta no dia aparecia verde, porque a variação era positiva, mesmo
 * a conta estando na lista por ser uma das piores em saúde atual (fallback de "sem série
 * comparável ainda", quando não há dois dias de varredura — ver `readAccountsAtRisk` na API).
 * A cor agora segue a MESMA regra que decide quem entra nesta lista, não uma leitura à parte.
 */
const ACCOUNT_HEALTH_BADGE: Record<string, BadgeVariant> = {
  saudavel: "success",
  atencao: "warning",
  risco: "danger",
  critico: "danger",
};

const ACCOUNT_HEALTH_LABEL: Record<string, string> = {
  saudavel: "Saudável",
  atencao: "Atenção",
  risco: "Risco",
  critico: "Crítico",
};

/** O sufixo da variação, já com o sinal explícito. Sem variação, string vazia. */
function accountDeltaSuffix(delta: number | null): string {
  if (delta === null || delta === 0) return "";
  return ` (${delta > 0 ? "+" : "−"}${Math.abs(delta)})`;
}

/** Dia/mês de um `timestamptz`, ancorado no fuso do produto — nunca no do navegador. */
function formatDayMonth(value: string | null): string {
  return value ? formatEventDateShort(value) : "—";
}

/**
 * O erro DESTE bloco. Renderiza no topo do corpo do bloco, acima do que carregou.
 *
 * Fase 1 do doc 19, entregável 5: um bloco pode falhar em parte (a agenda tem três fontes) e
 * ainda ter o que mostrar — por isso o erro acompanha o conteúdo em vez de substituí-lo.
 */
function BlockError({
  blockErrors,
  block,
  className = "mb-2.5",
}: {
  blockErrors: TodayOverviewDto["blockErrors"];
  block: TodayBlockKey;
  className?: string;
}) {
  const message = blockErrors[block];
  if (!message) return null;
  return <InlineError message={message} variant="banner" className={className} />;
}

/** BLOCO 1 — central de pendências. Sempre visível (não é desligável). */

/** As 6 chaves de `pending` por trás dos contadores com painel — tudo que não navega direto. */
type PendingPanelKey =
  | "contasSemDono"
  | "overdueTasks"
  | "overdueClosings"
  | "waitingCommunications"
  | "ambiguousLeads"
  | "pendingOpportunityMessages";

/**
 * Um dos 7 contadores da faixa — ícone, rótulo e número na mesma anatomia, para a linha ficar
 * simétrica (feedback do dono, F1: "encaixar as informacoes simetricamente igual o print").
 * Dois contadores (Aprovações, Recomendações de IA) navegam direto para a fila própria — a
 * decisão saiu do Meu Dia. Os outros 5 alternam um painel logo abaixo, via `aria-expanded` /
 * `aria-controls`. Sem itens, o contador fica `disabled` em vez de levar a lugar nenhum vazio.
 */
function PendingCounter({
  icon: Icon,
  label,
  count,
  expanded,
  controls,
  onClick,
  className,
  unavailable = false,
}: {
  icon: LucideIcon;
  label: string;
  count: number;
  /** A leitura do bloco falhou: o número não é conhecido, e "0" afirmaria ausência. */
  unavailable?: boolean;
  expanded?: boolean;
  controls?: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={unavailable || count === 0}
      aria-expanded={controls ? expanded : undefined}
      aria-controls={controls}
      // Padding vertical menor (feedback F1, 2a rodada): ~56px por contador contra ~76px
      // antes, pros 7 contadores caberem no orcamento de 128px da Central de pendencias. Com o
      // 8º contador (so para quem atende a fila de contas sem dono) a grade vira 2 linhas no
      // tablet (`md:grid-cols-4`): 2 x 56px = 112px, ainda dentro do mesmo orcamento.
      className={`flex flex-col items-start gap-0.5 px-3.5 py-2 text-left disabled:cursor-default disabled:opacity-50 ${className ?? ""}`}
    >
      {/* U-CRMB-21 (QA F3, 09/11/2026, CMCRM-049): abaixo de `md` a grade tem só 2 colunas
       * (mais larga por célula) — rótulos como "Recomendações de IA"/"Fechamentos atrasados"
       * quebram em 2 linhas em vez do `truncate` de uma linha só. De `md` para cima são 7
       * colunas (4 no tablet, 8 em `xl`, quando há o 8º contador) — célula estreita, orçamento
       * de altura de 56px do comentário acima: ali o truncamento com `title` continua. */}
      <span className="flex min-w-0 items-start gap-1.5 type-aux text-text-muted">
        <Icon aria-hidden className="h-4 w-4 shrink-0" />
        <span className="line-clamp-2 md:truncate" title={label}>
          {label}
        </span>
      </span>
      <span className="type-kpi text-text tabular-nums">{unavailable ? "—" : count}</span>
    </button>
  );
}

/** Um dos dois links de texto do cabeçalho — mesma anatomia, só muda rótulo e destino. */
function PendingHeaderLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-my-1 flex items-center gap-1 py-1 font-sans text-xs font-medium text-accent hover:underline"
    >
      {label}
      <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
    </button>
  );
}

/**
 * Grade dos contadores. **Literais completos, escolhidos por condição** — o Tailwind só enxerga
 * classe escrita por inteiro no código-fonte; `md:grid-cols-${n}` não geraria nada.
 * 7 contadores: a grade de sempre. 8 (quem atende a fila de contas sem dono): duas linhas de 4
 * no tablet — 8 colunas a 768px dariam ~90px úteis por célula e "Recomendações de IA" sumiria —
 * e uma linha de 8 em `xl`.
 */
const PENDING_GRID_7 =
  "grid grid-cols-2 divide-x divide-y divide-border rounded-lg border border-border md:grid-cols-7 md:divide-y-0";
const PENDING_GRID_8 =
  "grid grid-cols-2 divide-x divide-y divide-border rounded-lg border border-border md:grid-cols-4 xl:grid-cols-8 xl:divide-y-0";

function PendingSection({
  pending,
  pendingCount,
  blockErrors,
  navigate,
  showOwnerless,
  onOwnerAssigned,
  onReload,
}: {
  pending: TodayOverviewDto["pending"];
  pendingCount: number;
  blockErrors: TodayOverviewDto["blockErrors"];
  navigate: NavigateFn;
  /** O 8º contador aparece: a pessoa atende a fila (ou a leitura falhou) e não ocultou o bloco. */
  showOwnerless: boolean;
  onOwnerAssigned: (companyId: string) => void;
  onReload: () => void;
}) {
  const ownerless = pending.contasSemDono;
  const [openPanel, setOpenPanel] = useState<PendingPanelKey | null>(null);
  const togglePanel = (panel: PendingPanelKey) =>
    setOpenPanel((current) => (current === panel ? null : panel));

  return (
    <SectionCard
      className="lg:col-span-12"
      title="Central de pendências"
      // Descricao sobe para a linha do titulo (feedback F1, 2a rodada): a frase de contagem
      // tinha linha propria so para isso.
      inlineDescription
      description={
        pendingCount === 0
          ? "Nada exige sua decisão agora."
          : `${pendingCount} ${pendingCount === 1 ? "item espera" : "itens esperam"} por você`
      }
      actions={
        <>
          <PendingHeaderLink
            label="Fila de aprovações"
            onClick={() => navigate({ to: "/app/approvals" })}
          />
          <PendingHeaderLink
            label="Abrir Inteligência"
            onClick={() => navigate({ to: "/app/intelligence/ai-analysis" })}
          />
        </>
      }
      bodyClassName="flex flex-col gap-3.5"
    >
      <BlockError blockErrors={blockErrors} block="pendencias" />
      {pending.approvals
        .filter((a) => a.aguardandoDe)
        .map((a) => (
          <p key={a.id} className="font-sans type-aux text-text-muted">
            Seu pedido “{a.subject}” está aguardando decisão de {a.aguardandoDe}.
          </p>
        ))}
      {showOwnerless ? <BlockError blockErrors={blockErrors} block="contas_sem_dono" /> : null}

      {/*
        7 contadores de mesma largura (8 para quem atende a fila de contas sem dono) (feedback F1 do dono). Aprovações e Recomendações de IA
        navegam para a fila própria — aprovar/rejeitar saiu do Meu Dia. Os outros 5 abrem, aqui
        embaixo, a mesma lista de sempre.
      */}
      <div className={showOwnerless ? PENDING_GRID_8 : PENDING_GRID_7}>
        <PendingCounter
          icon={FileCheck}
          label="Aprovações"
          count={pending.approvals.filter((a) => !a.aguardandoDe).length}
          onClick={() => navigate({ to: "/app/approvals" })}
        />
        <PendingCounter
          icon={Sparkles}
          label="Recomendações de IA"
          count={pending.aiRecommendations.length}
          onClick={() => navigate({ to: "/app/intelligence/ai-analysis" })}
        />
        <PendingCounter
          icon={Clock}
          label="Tarefas vencidas"
          count={pending.overdueTasks.length}
          expanded={openPanel === "overdueTasks"}
          controls="pendencias-painel-tarefas"
          onClick={() => togglePanel("overdueTasks")}
        />
        <PendingCounter
          icon={CalendarX}
          label="Fechamentos atrasados"
          count={pending.overdueClosings.length}
          expanded={openPanel === "overdueClosings"}
          controls="pendencias-painel-fechamentos"
          onClick={() => togglePanel("overdueClosings")}
        />
        <PendingCounter
          icon={MessageSquare}
          label="Aguardando resposta"
          count={pending.waitingCommunications.length}
          expanded={openPanel === "waitingCommunications"}
          controls="pendencias-painel-comunicacoes"
          onClick={() => togglePanel("waitingCommunications")}
        />
        <PendingCounter
          icon={RefreshCw}
          label="Revisões pendentes"
          count={pending.ambiguousLeads.length}
          expanded={openPanel === "ambiguousLeads"}
          controls="pendencias-painel-leads"
          onClick={() => togglePanel("ambiguousLeads")}
        />
        <PendingCounter
          icon={Tag}
          label="CMPCP"
          count={
            pending.pendingOpportunityMessages.length + (pending.cmpcpDivergences?.length ?? 0)
          }
          expanded={openPanel === "pendingOpportunityMessages"}
          controls="pendencias-painel-mensagens"
          onClick={() => togglePanel("pendingOpportunityMessages")}
          // Com 7 contadores o último fica sozinho na linha do celular e ocupa as 2 colunas; com
          // 8 a conta fecha em pares e ele não ocupa mais.
          className={showOwnerless ? undefined : "col-span-2 md:col-span-1"}
        />
        {showOwnerless ? (
          <PendingCounter
            icon={UserX}
            label="Contas sem responsável"
            count={ownerless?.total ?? 0}
            unavailable={!ownerless}
            expanded={openPanel === "contasSemDono"}
            controls="pendencias-painel-contas-sem-dono"
            onClick={() => togglePanel("contasSemDono")}
          />
        ) : null}
      </div>

      {showOwnerless && ownerless && openPanel === "contasSemDono" ? (
        <div id="pendencias-painel-contas-sem-dono">
          <PendingOwnerList
            block={ownerless}
            onAssigned={onOwnerAssigned}
            onReload={onReload}
            onSeeAll={() => navigate({ to: "/app/companies", search: { semDono: true } })}
          />
        </div>
      ) : null}

      {openPanel === "overdueTasks" ? (
        <div id="pendencias-painel-tarefas">
          <PendingList
            title="Tarefas vencidas"
            items={pending.overdueTasks.map((task) => ({
              id: task.id,
              label: task.title,
              detail: `venceu em ${formatDayMonth(task.dueAt)}`,
            }))}
            onOpen={() => navigate({ to: "/app/tasks" })}
          />
        </div>
      ) : null}
      {openPanel === "overdueClosings" ? (
        <div id="pendencias-painel-fechamentos">
          <PendingList
            title="Fechamentos atrasados"
            items={pending.overdueClosings.map((opportunity) => ({
              id: opportunity.id,
              label: opportunity.name,
              detail: `${opportunity.daysOverdue} dia(s) · ${formatCurrencyBRL(opportunity.value)}`,
            }))}
            onOpen={() => navigate({ to: "/app/opportunities" })}
          />
        </div>
      ) : null}
      {openPanel === "waitingCommunications" ? (
        <div id="pendencias-painel-comunicacoes">
          <PendingList
            title="Aguardando resposta"
            items={pending.waitingCommunications.map((communication) => ({
              id: communication.id,
              label: communication.contactName ?? communication.channel,
              detail: `última mensagem ${formatDayMonth(communication.lastMessageAt)}`,
            }))}
            onOpen={() => navigate({ to: "/app/communications" })}
          />
        </div>
      ) : null}
      {openPanel === "ambiguousLeads" ? (
        <div id="pendencias-painel-leads">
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
      ) : null}
      {openPanel === "pendingOpportunityMessages" ? (
        <div id="pendencias-painel-mensagens">
          <PendingOpportunityMessagesList
            items={pending.pendingOpportunityMessages}
            divergences={pending.cmpcpDivergences ?? []}
            navigate={navigate}
          />
        </div>
      ) : null}
    </SectionCard>
  );
}

/**
 * F5 (mensageria interna Comercial↔PreSales) — quinto tipo de pendência da central de
 * pendências, mesmo estilo visual das colunas de `PendingList` acima. Não reaproveita
 * `PendingList` porque aqui cada ITEM precisa levar a uma oportunidade DIFERENTE (a
 * Oportunidade 360 correspondente) — `PendingList` só tem um "Ver todos" único, apontando
 * para uma fila genérica (mesmo padrão de "Aguardando resposta" → `/app/communications`), o
 * que não serve aqui: não existe fila própria de mensageria, quem mostra a conversa é a
 * própria Oportunidade 360. Sem deep-link para a aba "Mensagens" — não há precedente de
 * seleção de aba por URL nas abas da Oportunidade 360 hoje (`Tabs` do design-system não é
 * controlada por querystring/hash em nenhuma tela deste app); abrir a oportunidade já cobre o
 * pedido ("senão, link pra página da oportunidade basta").
 */
function PendingOpportunityMessagesList({
  items,
  divergences,
  navigate,
}: {
  items: TodayOverviewDto["pending"]["pendingOpportunityMessages"];
  divergences: NonNullable<TodayOverviewDto["pending"]["cmpcpDivergences"]>;
  navigate: NavigateFn;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-page-bg px-3 py-3">
      {divergences.length > 0 ? (
        <>
          <h3 className="type-eyebrow text-text-muted">Valores a conferir</h3>
          <ul className="flex flex-col gap-2">
            {divergences.map((item) => (
              <li key={item.id} className="flex min-w-0 flex-col">
                <button
                  type="button"
                  onClick={() => void navigate({ to: `/app/opportunities/${item.opportunityId}` })}
                  className="flex min-w-0 flex-col break-words text-left hover:text-accent"
                >
                  <span className="type-aux text-text">{item.opportunityName}</span>
                  <span className="font-sans type-aux text-warning">{item.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <h3 className="type-eyebrow text-text-muted">Mensagens do CMPCP</h3>
        <span className="font-sans text-xs font-semibold text-text tabular-nums">
          {items.length}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nada pendente.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.slice(0, 4).map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col">
              <button
                type="button"
                onClick={() => void navigate({ to: `/app/opportunities/${item.opportunityId}` })}
                className="flex min-w-0 flex-col text-left hover:text-accent"
              >
                <span className="truncate type-aux text-text">{item.opportunityName}</span>
                <span className="truncate font-sans type-aux text-text-muted">
                  {item.lastMessagePreview ?? "sem prévia"} · {formatDayMonth(item.lastMessageAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** O clique na etapa abre a lista dos mesmos negócios: abertos e do mesmo responsável. */
function FunilDaCarteira({
  owned,
  navigate,
}: {
  owned: TodayOverviewDto["commercial"]["pipelineOwned"];
  navigate: NavigateFn;
}) {
  return (
    <FunilPorEtapa
      stages={owned.funnel}
      filtro={{
        situacao: "aberta",
        ...(owned.ownerUserId ? { responsavel: owned.ownerUserId } : {}),
      }}
      onAbrir={(parametros) => void navigate({ to: "/app/opportunities", search: parametros })}
    />
  );
}

/** BLOCO 2 — painel comercial. */
function CommercialPanelSection({
  commercial,
  funnelTotal,
  hasRealOrigins,
  blockErrors,
  navigate,
  funnelClassName,
  originClassName,
}: {
  commercial: TodayOverviewDto["commercial"];
  funnelTotal: number;
  hasRealOrigins: boolean;
  blockErrors: TodayOverviewDto["blockErrors"];
  navigate: NavigateFn;
  funnelClassName: string;
  originClassName: string;
}) {
  const podeEscrever = usePodeEscrever();
  const coverage = commercial.stakeholderCoverage;
  return (
    /*
      Feedback do dono (F1, doc 12/10): "painel comercial" continua UM bloco logico (um
      toggle, um BlockError, um titulo), mas vira TRES cartoes na grade — os indicadores
      numa linha propria, funil e origem dividindo a linha de baixo com o briefing.
      `div.contents` tira este wrapper do fluxo: os tres `SectionCard` abaixo sao filhos
      diretos da grade de `PAGE_FRAME`, nao um filho so. `funnelClassName`/
      `originClassName` vem de `computeTodayGridSpans`, calculados em `TodayPage`.
    */
    <div className="contents">
      <SectionCard
        title="Painel comercial"
        className="lg:col-span-12"
        bodyClassName="flex flex-col gap-3.5"
      >
        <BlockError blockErrors={blockErrors} block="painel_comercial" />

        {/*
        Os quatro indicadores passam pela MESMA anatomia (`KpiCard`), que é o entregável 1 da
        Fase 1 do doc 19. `delta.trend` vem do backend já como direção SEMÂNTICA — em "tempo
        médio de resposta", uma queda chega como `positivo`, porque menor é melhor ali.
      */}
        <KpiRow columns={4}>
          <KpiCard
            label="Pipeline sob sua responsabilidade"
            value={formatarTotaisPorMoeda(
              commercial.pipelineOwned.valueByCurrency,
              commercial.pipelineOwned.value,
            )}
            delta={
              commercial.pipelineOwned.deltaPct !== undefined
                ? {
                    text: formatDeltaPct(commercial.pipelineOwned.deltaPct),
                    trend: commercial.pipelineOwned.trend,
                  }
                : undefined
            }
            caption={
              commercial.pipelineOwned.deltaPct !== undefined
                ? "vs. 7 dias atrás"
                : "Oportunidades abertas na sua carteira"
            }
            sparklinePoints={commercial.pipelineOwned.sparkline}
          />
          <KpiCard
            label="Tempo médio de resposta"
            value={`${commercial.avgResponseTimeHours.value.toLocaleString("pt-BR", {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            })} h`}
            delta={
              commercial.avgResponseTimeHours.deltaPct !== undefined
                ? {
                    text: formatDeltaPct(commercial.avgResponseTimeHours.deltaPct),
                    trend: commercial.avgResponseTimeHours.trend,
                  }
                : undefined
            }
            caption="Média dos últimos 7 dias"
            sparklinePoints={commercial.avgResponseTimeHours.sparkline}
          />
          <KpiCard
            label="Aprovação das recomendações de IA"
            value={formatPercentFromPoints(commercial.aiRecommendationApprovalRate.value)}
            delta={
              commercial.aiRecommendationApprovalRate.deltaPts !== undefined
                ? {
                    text: formatDeltaPts(commercial.aiRecommendationApprovalRate.deltaPts),
                    trend: commercial.aiRecommendationApprovalRate.trend,
                  }
                : undefined
            }
            caption="Itens de IA decididos nos últimos 7 dias"
            sparklinePoints={commercial.aiRecommendationApprovalRate.sparkline}
          />
          {commercial.monthTarget ? (
            <KpiCard
              label={`Meta: ${commercial.monthTarget.label}`}
              value={formatPercentFromRatio(commercial.monthTarget.attainmentRatio)}
              scale="do alvo"
              caption={formatTargetProgress(
                commercial.monthTarget.actualValue,
                commercial.monthTarget.targetValue,
                commercial.monthTarget.unit,
              )}
            />
          ) : (
            /*
            Era o quarto ladrilho que INVERTIA rótulo e valor: um `MeterTile` cujo `valueLabel`
            era "12/40", com o rótulo pesando mais que o número que ele nomeia. Agora o valor é
            o número coberto e "de 40" é a escala, na tipografia de escala — a mesma resposta
            que `formatScore` dá para o "48 de quanto".
          */
            <KpiCard
              label="Cobertura de stakeholders"
              value={formatCount(coverage.coveredCount)}
              scale={`de ${formatCount(coverage.totalCount)}`}
              caption="Oportunidades abertas com decisor mapeado"
            />
          )}
        </KpiRow>
      </SectionCard>

      <SectionCard
        title="Funil"
        headingLevel={3}
        className={`${funnelClassName} h-full`}
        bodyClassName="flex flex-1 min-w-0 flex-col gap-2"
      >
        {funnelTotal > 0 ? (
          <FunilDaCarteira owned={commercial.pipelineOwned} navigate={navigate} />
        ) : null}
        {funnelTotal === 0 && canAssertEmpty(blockErrors, "painel_comercial") ? (
          <CompactEmptyState
            icon={Filter}
            title="Sem funil para mostrar"
            description="Nenhuma oportunidade aberta na sua carteira — o funil desenha o que existe, não um exemplo."
            action={
              podeEscrever ? (
                <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
                  Criar oportunidade
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </SectionCard>

      <SectionCard
        title="Origem das oportunidades"
        headingLevel={3}
        className={`${originClassName} h-full`}
        bodyClassName="flex flex-1 min-w-0 flex-col gap-2"
      >
        {hasRealOrigins ? (
          <DistributionPieChart
            size={132}
            slices={commercial.originDistribution}
            formatValue={(value) => formatCount(value)}
          />
        ) : null}
        {!hasRealOrigins && canAssertEmpty(blockErrors, "painel_comercial") ? (
          <CompactEmptyState
            icon={PieChart}
            title="Sem origem registrada"
            description="Nenhuma oportunidade aberta tem origem preenchida — uma pizza de uma fatia só não diz nada."
            action={
              podeEscrever ? (
                <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
                  Preencher origem
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </SectionCard>
    </div>
  );
}

/** A linha de contexto do briefing: quando foi gerado, ou por que ainda não foi. */
function briefingDescription(briefing: TodayOverviewDto["briefing"]): string {
  if (!briefing.generatedAt)
    return "Uma chamada de IA por dia, sob pedido — nada é gerado sozinho.";
  return `Gerado hoje às ${formatEventTime(briefing.generatedAt)} · uma chamada de IA por dia`;
}

/** A mensagem de falha da GERAÇÃO — distinta da falha de CARREGAMENTO do bloco (`blockErrors`). */
function briefingFailureMessage(briefing: TodayOverviewDto["briefing"]): string {
  if (!briefing.errorMessage) return "A geração do briefing falhou.";
  return `A geração do briefing falhou: ${textoDeFalha(briefing.errorMessage)}`;
}

/** CRM-AUD: `POST /today/briefing` exige `business.write` — quem só lê não vê o botão. */
function GerarBriefing({
  podeGerar,
  generating,
  onGenerate,
}: {
  podeGerar: boolean;
  generating: boolean;
  onGenerate: () => void;
}) {
  const custo = useCustoDeIa(podeGerar ? "agente:assistente-comercial" : null);
  if (!podeGerar) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button onClick={onGenerate} disabled={generating || custo.bloqueado}>
        {generating ? "Gerando…" : "Gerar briefing"}
      </Button>
      <AvisoDeCustoDeIa custo={custo} />
    </div>
  );
}

/** R2-09: o envio diário roda sozinho; o custo máximo aparece onde ele é ligado. */
function CustoDoEnvioDiario() {
  const custo = useCustoDeIa("agente:assistente-comercial");
  return <AvisoDeCustoDeIa custo={custo}>Cada envio diário é uma ação de IA.</AvisoDeCustoDeIa>;
}

/** BLOCO 3 — briefing do dia. */
function BriefingSection({
  briefing,
  briefingBusy,
  blockErrors,
  onGenerate,
  podeGerar,
  className,
}: {
  briefing: TodayOverviewDto["briefing"];
  briefingBusy: boolean;
  blockErrors: TodayOverviewDto["blockErrors"];
  onGenerate: () => void;
  /** CRM-AUD: `POST /today/briefing` exige `business.write` — quem só lê não vê o botão. */
  podeGerar: boolean;
  className: string;
}) {
  const generating = briefingBusy || briefing.status === "em_execucao";
  return (
    <SectionCard
      title="Briefing do dia"
      className={`${className} h-full`}
      // Descricao sobe para a linha do titulo (feedback do dono): o conteudo dos 3 cartoes
      // da linha de cima passa a comecar na mesma altura; se nao couber em 591px, trunca.
      inlineDescription
      description={briefingDescription(briefing)}
      // Corpo em coluna flex que ocupa a altura do cartao (feedback do dono 12/10): sem isto
      // o `CompactEmptyState` do estado vazio nao tem o que esticar, e o botao "Gerar
      // briefing" fica em alturas diferentes do "Criar oportunidade"/"Preencher origem" dos
      // cartoes irmaos Funil/Origem.
      bodyClassName="flex flex-1 flex-col gap-2"
      actions={
        briefing.status === "concluido" || briefing.lines.length === 0 ? null : (
          <GerarBriefing podeGerar={podeGerar} generating={generating} onGenerate={onGenerate} />
        )
      }
    >
      <BlockError blockErrors={blockErrors} block="briefing" />
      {briefing.lines.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {briefing.lines.map((line) => (
            <li key={line} className="type-body text-text">
              • <RestrictedMarkdownInline text={textoDaIA(line)} />
            </li>
          ))}
        </ul>
      ) : briefing.status === "falha" ? (
        <InlineError message={briefingFailureMessage(briefing)} />
      ) : (
        <CompactEmptyState
          icon={FileText}
          title={generating ? "Gerando o briefing de hoje…" : "Nenhum briefing gerado hoje"}
          description="O briefing lê as suas pendências, a sua agenda e o seu pipeline e devolve o que muda o seu dia."
          action={
            <GerarBriefing podeGerar={podeGerar} generating={generating} onGenerate={onGenerate} />
          }
        />
      )}
    </SectionCard>
  );
}

/** BLOCO 4 — foco e contas em risco. */
function FocusSection({
  focus,
  blockErrors,
  navigate,
}: {
  focus: TodayOverviewDto["focus"];
  blockErrors: TodayOverviewDto["blockErrors"];
  navigate: NavigateFn;
}) {
  const podeEscrever = usePodeEscrever();
  const podeVerTudo = !avisoDeEscopoProprio(
    useContext(ShellDataContext)?.user ?? null,
    "as contas",
  );
  const opportunities = focus.opportunities.slice(0, FOCUS_LIST_LIMIT);
  const accountsAtRisk = focus.accountsAtRisk.slice(0, FOCUS_LIST_LIMIT);
  return (
    <SectionCard
      title="Foco e contas em risco"
      className="lg:col-span-12 h-full"
      bodyClassName="flex flex-1 flex-col gap-2"
    >
      <BlockError blockErrors={blockErrors} block="foco" />
      {focus.riskSeriesIncomplete && focus.accountsAtRisk.length > 0 ? (
        <p className="font-sans type-aux text-warning">
          A série de saúde por conta ainda não tem dois dias — não há como afirmar queda. Mostrando
          as contas com pior saúde atual.
        </p>
      ) : null}
      {/*
        As duas colunas alinham LINHA A LINHA: cada item tem a mesma altura mínima, o título
        ocupa uma linha (`truncate`) e o motivo no máximo duas (`line-clamp-2`). Com listas de
        alturas livres, o segundo item da esquerda começava no meio do segundo da direita, e a
        faixa inteira parecia desalinhada mesmo com os dois lados corretos.
      */}
      {/* 60/40 (feedback F1, como no print): foco pesa mais que contas em risco. */}
      <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-1.5">
          {/*
            No maximo 3 itens por coluna (feedback F1, 2a rodada, como no print); o link do
            cabecalho leva o total quando ha mais — o dado nao some, fica a um clique.
          */}
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="type-eyebrow text-text-muted">
              Foco do dia
              <span className="ml-1.5 font-sans type-aux font-normal normal-case text-text-muted">
                {focus.opportunities.length}{" "}
                {focus.opportunities.length === 1 ? "oportunidade" : "oportunidades"}
              </span>
            </h3>
            <PendingHeaderLink
              label={
                focus.opportunities.length > FOCUS_LIST_LIMIT
                  ? `Ver oportunidades (${focus.opportunities.length})`
                  : "Ver oportunidades"
              }
              onClick={() => navigate({ to: "/app/opportunities" })}
            />
          </div>
          {focus.opportunities.length === 0 && canAssertEmpty(blockErrors, "foco") ? (
            <EmptyState
              className={EMPTY_INLINE}
              title="Nenhuma oportunidade aberta"
              description="Sem carteira aberta não há o que priorizar hoje."
              action={
                podeEscrever ? (
                  <Button
                    variant="secondary"
                    onClick={() => navigate({ to: "/app/opportunities" })}
                  >
                    Criar oportunidade
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {opportunities.map((opportunity) => (
                <li key={opportunity.id} className="flex min-h-[60px] flex-col gap-1 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate type-body font-semibold text-text">
                      {opportunity.name}
                    </span>
                    <div className="ml-auto flex items-center gap-2">
                      <span className={OPPORTUNITY_VALUE_CLASS}>
                        {formatCurrencyBRL(opportunity.value)}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`${opportunity.hasNextAction ? "Ver" : "Definir"} ação — ${opportunity.name}`}
                        onClick={() =>
                          navigate({
                            to: "/app/opportunities/$opportunityId",
                            params: { opportunityId: opportunity.id },
                            search: opportunity.hasNextAction ? {} : { acao: true },
                          })
                        }
                      >
                        {opportunity.hasNextAction ? "Ver ação" : "Definir ação"}
                      </Button>
                    </div>
                  </div>
                  <p
                    className={`line-clamp-2 font-sans type-aux ${SEVERITY_TEXT_CLASS[SEVERITY_BADGE[opportunity.severity] ?? "inactive"]}`}
                  >
                    {textoDaIA(opportunity.why.join(" · ")) || "Sem fator de risco registrado."}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Divisoria vertical entre as duas metades, so onde a grade ja e 2 colunas. */}
        <div className="flex min-w-0 flex-col gap-1.5 lg:border-l lg:border-border lg:pl-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="type-eyebrow text-text-muted">Contas em risco</h3>
            <PendingHeaderLink
              label={
                focus.accountsAtRisk.length > FOCUS_LIST_LIMIT
                  ? `Ver contas (${focus.accountsAtRisk.length})`
                  : "Ver contas"
              }
              onClick={() => navigate({ to: "/app/companies" })}
            />
          </div>
          {focus.accountsAtRisk.length === 0 && canAssertEmpty(blockErrors, "foco") ? (
            <EmptyState
              className={EMPTY_INLINE}
              title="Nenhuma medição de saúde registrada"
              description={
                podeVerTudo
                  ? "A varredura diária de saúde de conta ainda não rodou nesta organização."
                  : "Nenhuma medição de saúde nas contas do seu acesso."
              }
              action={
                <Button variant="secondary" onClick={() => navigate({ to: "/app/companies" })}>
                  Ver empresas
                </Button>
              }
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {accountsAtRisk.map((account) => (
                <li key={account.companyId} className="flex min-h-[60px] flex-col gap-1 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate type-body font-semibold text-text">
                      {account.name}
                    </span>
                    <div className="ml-auto flex items-center gap-2">
                      {/*
                        O score aparecia como um `48` solto — o achado literal do inventário.
                        `formatScoreInline` diz "48 de 100". A cor do indicador segue a faixa de
                        severidade de `assessAccountHealth` (mesma regra que decide quem entra
                        nesta lista), não o sinal da variação do dia — ver `ACCOUNT_HEALTH_BADGE`.
                        A variação continua no texto, só não decide mais a cor.
                      */}
                      <Badge
                        className={VALUE_BADGE}
                        variant={ACCOUNT_HEALTH_BADGE[account.severity] ?? "inactive"}
                        title={`${ACCOUNT_HEALTH_LABEL[account.severity] ?? account.severity} — ${formatScoreInline(account.score)}`}
                      >
                        {formatScoreInline(account.score)}
                        {accountDeltaSuffix(account.delta)}
                      </Badge>
                      <button
                        type="button"
                        className="-my-1 flex items-center gap-1 py-1 font-sans text-xs font-medium text-accent hover:underline"
                        aria-label={`Abrir conta — ${account.name}`}
                        onClick={() => navigate({ to: `/app/companies/${account.companyId}` })}
                      >
                        Abrir conta
                        <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="line-clamp-2 font-sans type-aux text-text-muted">
                    {account.topFactor ?? "Sem fator dominante registrado."}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

/** Bloco "metas pessoais" do próprio usuário; a liderança também as lê. */
function PersonalTargetsSection({
  personalTargets,
  blockErrors,
  onCreated,
  className,
  wide,
}: {
  personalTargets: TodayOverviewDto["personalTargets"];
  blockErrors: TodayOverviewDto["blockErrors"];
  onCreated: () => void;
  className: string;
  /** A grade interna so cabe em 2-3 colunas quando o cartao tem a linha inteira (sem
   * agenda visivel); dividindo a linha com os tres cartoes da agenda (span 3), vira 1 coluna. */
  wide: boolean;
}) {
  return (
    <SectionCard
      title="Minhas metas"
      className={`${className} h-full`}
      bodyClassName="flex flex-1 flex-col gap-2"
      // Descricao fora do fluxo (feedback do dono 12/10: simetria e criterio de aceite) — a
      // frase de 2 linhas nao cabe na mesma linha do titulo neste cartao (so 1 de 4 na
      // fileira, mais estreito que o Briefing), e empurrava o conteudo 18px abaixo dos outros
      // tres. Vira tooltip do titulo + texto sr-only (ver `descriptionSrOnly` em `ui.tsx`).
      descriptionSrOnly
      description="Metas pessoais: a liderança (Administrador, Diretor e Gestor) vê; só você altera."
      actions={
        personalTargets.length > 0 ? (
          <CreateSalesTargetDialog personalOnly triggerLabel="+ Meta" onCreated={onCreated} />
        ) : null
      }
    >
      <BlockError blockErrors={blockErrors} block="metas_pessoais" />
      {personalTargets.length === 0 && canAssertEmpty(blockErrors, "metas_pessoais") ? (
        /*
          Era "Você ainda não criou nenhuma meta pessoal." — uma frase solta que informa e não
          resolve. O botão abre o MESMO diálogo de `/app/reports`, extraído para `shared/` na
          Fase 1 do doc 19: uma implementação só, duas superfícies. Sem moldura tracejada —
          mesma anatomia dos cartões Funil/Origem, topo alinhado, sem buraco vazio do lado.
        */
        <CompactEmptyState
          icon={Target}
          title="Você ainda não tem meta pessoal"
          description="Meta pessoal fica fora do forecast oficial. A liderança (Administrador, Diretor e Gestor) vê; só você altera."
          action={
            <CreateSalesTargetDialog personalOnly triggerLabel="Criar meta" onCreated={onCreated} />
          }
        />
      ) : (
        /*
          Feedback dono 12/10 + achado medido 13/10: com 6 metas o cartao media ~720px e
          estirava a linha inteira (vizinhos com ~250px). A lista passa a rolar DENTRO do
          cartao a partir de `lg` (onde a grade de 12 colunas existe) — piso de `min-h-56`
          mostra 2 metas inteiras, teto de `max-h-64` para nao ditar a altura da linha.
        */
        <div
          className={`flex-1 grid grid-cols-1 gap-3 lg:min-h-56 lg:max-h-64 lg:overflow-y-auto ${wide ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}
        >
          {personalTargets.map((target) => (
            <div key={target.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words type-aux font-medium text-text">
                  {semDataIso(target.label)}
                </span>
                <Badge variant={TARGET_BADGE[target.status] ?? "inactive"}>
                  {TARGET_LABEL[target.status] ?? target.status}
                </Badge>
              </div>
              {target.ownerName ? (
                <span className="font-sans type-aux text-text-muted">
                  {target.ownerName}
                  {target.periodStart && target.periodEnd
                    ? ` · ${formatDateOnly(target.periodStart)} a ${formatDateOnly(target.periodEnd)}`
                    : ""}
                </span>
              ) : null}
              {/*
                `MeterTile` continua aqui, e SÓ aqui: numa meta, a barra é a informação (quanto
                do alvo já foi cumprido). Na faixa de KPI ela era só uma quarta anatomia.
              */}
              <MeterTile
                label={target.metricLabel}
                valueLabel={formatPercentFromRatio(target.attainmentRatio)}
                pct={Math.max(0, Math.min(1, target.attainmentRatio)) * 100}
                caption={formatTargetProgress(target.actualValue, target.targetValue, target.unit)}
              />
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

/**
 * Bloco "agenda e tarefas" — logicamente UM bloco (um toggle, um `BlockError`, um título),
 * mas vira TRÊS cartões na grade: mesma técnica de `CommercialPanelSection`. `div.contents`
 * tira este wrapper do fluxo — o `BlockError` (quando há) e os três `SectionCard` abaixo são
 * filhos diretos da grade de `PAGE_FRAME`. Feedback do dono: simetria é critério de aceite,
 * não gosto — os três cartões (reuniões, agenda sincronizada, tarefas) têm a MESMA anatomia
 * dos cartões de cima (Funil/Origem): borda, raio, sombra e padding do `SectionCard`,
 * conteúdo direto no corpo, sem caixa tracejada por dentro. `className` vem de
 * `computeTodayGridSpans` e é o MESMO para os três — dividem a linha em partes iguais entre
 * si, com "Minhas metas" ao lado ou sozinhos.
 */
function AgendaSection({
  agenda,
  blockErrors,
  navigate,
  className,
}: {
  agenda: TodayOverviewDto["agenda"];
  blockErrors: TodayOverviewDto["blockErrors"];
  navigate: NavigateFn;
  className: string;
}) {
  const podeEscrever = usePodeEscrever();
  return (
    <div className="contents">
      <BlockError blockErrors={blockErrors} block="agenda" className="lg:col-span-12" />

      <SectionCard
        title="Reuniões de hoje"
        headingLevel={3}
        className={`${className} h-full`}
        bodyClassName="flex flex-1 flex-col gap-2"
      >
        {/* Título do bloco lógico, preservado para leitor de tela e para o teste — `sr-only`
            no primeiro dos três cartões, sem item de grade próprio, sem linha/gap vazio. */}
        <h2 className="sr-only">Agenda e tarefas</h2>
        {agenda.meetings.length === 0 && canAssertEmpty(blockErrors, "agenda") ? (
          <CompactEmptyState
            icon={CalendarClock}
            title="Nenhuma reunião hoje"
            description="Nada marcado para hoje na agenda do CRM."
            action={
              podeEscrever ? (
                <Button variant="secondary" onClick={() => navigate({ to: "/app/meetings" })}>
                  Agendar reunião
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="flex flex-1 flex-col divide-y divide-border">
            {agenda.meetings.map((meeting) => (
              <li key={meeting.id} className="type-aux text-text py-1.5">
                {formatEventTime(meeting.scheduledAt)} · {meeting.title}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Agenda sincronizada"
        headingLevel={3}
        className={`${className} h-full`}
        bodyClassName="flex flex-1 flex-col gap-2"
      >
        {agenda.calendarEvents.length === 0 && canAssertEmpty(blockErrors, "agenda") ? (
          <CompactEmptyState
            icon={CalendarDays}
            title="Nenhum evento hoje"
            description="O calendário conectado não trouxe nenhum evento para hoje."
            action={
              <Button variant="secondary" onClick={() => navigate({ to: "/app/calendar" })}>
                Abrir calendário
              </Button>
            }
          />
        ) : (
          <ul className="flex flex-1 flex-col divide-y divide-border">
            {agenda.calendarEvents.map((event) => (
              <li key={event.id} className="type-aux text-text py-1.5">
                {event.allDay ? "Dia inteiro" : formatEventTime(event.startsAt)} · {event.title}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Tarefas"
        headingLevel={3}
        className={`${className} h-full`}
        bodyClassName="flex flex-1 flex-col gap-2"
      >
        {agenda.tasks.length === 0 && canAssertEmpty(blockErrors, "agenda") ? (
          /*
            ⚠ O título é literalmente o texto que `tasks-and-my-day.spec.ts:115` espera
            depois de concluir a tarefa em outra tela e ver o Meu Dia se atualizar sozinho
            pelo polling. O texto é a prova daquela spec — muda a moldura, não a frase.
          */
          <CompactEmptyState
            icon={ListTodo}
            title="Nenhuma tarefa em aberto para hoje."
            description="Tarefa vencida ou de hoje aparece aqui assim que existir."
            action={
              podeEscrever ? (
                <Button variant="secondary" onClick={() => navigate({ to: "/app/tasks" })}>
                  Criar tarefa
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="flex flex-1 flex-col divide-y divide-border">
            {agenda.tasks.slice(0, 8).map((task) => (
              <li key={task.id} className="type-aux text-text py-1.5">
                {task.title} <span className="text-text-muted">· {formatDayMonth(task.dueAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

/** Bloco do gestor — ranking e pontos de intervenção. Só renderiza quando `team` não é nulo. */
function TeamSection({
  team,
  blockErrors,
  navigate,
}: {
  team: NonNullable<TodayOverviewDto["team"]>;
  blockErrors: TodayOverviewDto["blockErrors"];
  navigate: NavigateFn;
}) {
  return (
    <SectionCard
      title="Equipe"
      className="lg:col-span-12"
      description="Visível para quem gerencia equipe — ranking e onde intervir."
      bodyClassName="flex flex-col gap-2"
    >
      <BlockError blockErrors={blockErrors} block="equipe" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="type-eyebrow text-text-muted">Ranking</h3>
          {team.ranking.length === 0 && canAssertEmpty(blockErrors, "equipe") ? (
            <EmptyState
              className={EMPTY_INLINE}
              title="Nenhum vendedor na sua equipe"
              description="Sem membros ativos não há ranking para montar."
              /*
                ⚠ Aponta para Pessoas, NÃO para Administração > Equipes. O bloco de equipe é
                liberado por `reports.view` + gerenciar equipe (ver `canSeeTeamData` no
                agregador), que NÃO implica perfil de administrador: um gestor comercial sem
                `org_admin` clicaria no botão e tomaria 403 na cara. A ação de um estado vazio
                tem de levar a algum lugar onde quem a vê pode entrar.
              */
              action={
                <Button variant="secondary" onClick={() => navigate({ to: "/app/people" })}>
                  Ver pessoas
                </Button>
              }
            />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {team.ranking.map((member, index) => (
                <li key={member.userId} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate type-aux text-text">
                    {index + 1}. {member.name}
                  </span>
                  <span className="flex-shrink-0 font-sans type-aux text-text-muted tabular-nums">
                    ganho 12m {formatCurrencyBRL(member.wonValue12m)} · aberto{" "}
                    {formatCurrencyBRL(member.openValue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="type-eyebrow text-text-muted">Onde intervir</h3>
          {team.interventions.length === 0 ? (
            /*
              Vazio SAUDÁVEL: ninguém com oportunidade parada é o resultado desejado, não uma
              lacuna de cadastro. Ver a nota de `PendingList` sobre por que este caso não ganha
              um botão de criação.
            */
            <p className="type-aux text-text-muted">
              Nenhum ponto de intervenção detectado — ninguém da equipe está com oportunidade parada
              ou sem próxima ação.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {team.interventions.map((item) => (
                <li key={item.userId} className="flex flex-col">
                  <span className="type-aux text-text">{item.name}</span>
                  <span className="font-sans type-aux text-text-muted">
                    {textoDaIA(item.reason)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

/** Painel de personalização — escolha de blocos opcionais + digest proativo (Fase 7, doc 14). */
function PersonalizationPanel({
  isManager,
  hasOwnerQueue,
  isVisible,
  onToggleBlock,
  digestPrefs,
  digestBusy,
  digestError,
  onDigestToggle,
  onDigestChannelChange,
}: {
  isManager: boolean;
  /** Atende a fila de contas sem dono: só quem atende vê a caixa do bloco. */
  hasOwnerQueue: boolean;
  isVisible: (block: MyDayBlock) => boolean;
  onToggleBlock: (block: MyDayBlock, visible: boolean) => void;
  digestPrefs: DigestPreferencesDto | null;
  digestBusy: boolean;
  digestError: string | null;
  onDigestToggle: (enabled: boolean) => void;
  onDigestChannelChange: (channel: DigestChannel) => void;
}) {
  return (
    <SectionCard
      title="Personalização"
      className="lg:col-span-12"
      description="O layout é fixo; escolha quais blocos aparecem. A preferência é salva para o seu usuário. A central de pendências não pode ser desligada."
      bodyClassName="flex flex-col gap-2"
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {OPTIONAL_BLOCKS.filter(
          (block) =>
            (block !== "equipe" || isManager) && (block !== "contas_sem_dono" || hasOwnerQueue),
        ).map((block) => (
          <label
            key={block}
            htmlFor={`block-${block}`}
            className="flex items-center gap-2 type-aux text-text"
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

      {/* Fase 7 do doc 14 — digest proativo: entrega o briefing por e-mail de manhã, sem esperar o usuário abrir a tela. */}
      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <label htmlFor="digest-toggle" className="flex items-center gap-2 type-aux text-text">
          <Checkbox
            id="digest-toggle"
            checked={digestPrefs?.digestEnabled ?? false}
            disabled={
              !digestPrefs ||
              digestBusy ||
              (!digestPrefs.digestEnabled && !digestPrefs.channelAvailability.email)
            }
            onChange={(event) => onDigestToggle(event.target.checked)}
          />
          Receber digest proativo (o mesmo briefing, entregue de manhã sem precisar abrir o Meu Dia)
        </label>
        <CustoDoEnvioDiario />
        {digestPrefs?.digestEnabled ? (
          <div className="ml-6 flex flex-wrap items-center gap-2">
            <span className="type-eyebrow text-text-muted">Canal:</span>
            <select
              id="digest-channel"
              value={digestPrefs.digestChannel ?? ""}
              disabled={digestBusy}
              onChange={(event) => onDigestChannelChange(event.target.value as DigestChannel)}
              className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
            >
              <option value="email" disabled={!digestPrefs.channelAvailability.email}>
                E-mail{digestPrefs.channelAvailability.email ? "" : " (não configurado)"}
              </option>
            </select>
          </div>
        ) : null}
        {digestPrefs && !digestPrefs.channelAvailability.email ? (
          <p className="ml-6 font-sans type-aux text-text-muted">
            Nenhum canal configurado nesta organização ainda — fale com o Administrador para
            configurar e-mail (Administração &gt; Integrações) antes de ligar o digest.
          </p>
        ) : null}
        {digestError ? <InlineError message={digestError} className="ml-6 type-aux" /> : null}
      </div>
    </SectionCard>
  );
}

/** Fora do componente para não somar à complexidade cognitiva de `TodayPage`. */
function formatMeuDiaSubtitle(data: TodayOverviewDto | null): string {
  if (!data) return "Painel do dia";
  const dataFormatada = new Date(data.generatedAt).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    timeZone: "America/Sao_Paulo",
  });
  const visao = data.role.isManager ? " · visão de gestor" : " · visão de vendedor";
  return `${dataFormatada}${visao}`;
}

function PersonalizarBlocosButton({
  customizing,
  onToggle,
}: {
  customizing: boolean;
  onToggle: () => void;
}) {
  return (
    <Button variant="secondary" onClick={onToggle}>
      {customizing ? "Fechar personalização" : "Personalizar blocos"}
    </Button>
  );
}

/** R4-3-003: o foco deixa as pendências, o briefing e a agenda; a saída fica sempre à vista. */
function AcoesDoMeuDia({
  foco,
  onFoco,
  customizing,
  onCustomizar,
}: {
  foco: boolean;
  onFoco: () => void;
  customizing: boolean;
  onCustomizar: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        variant="secondary"
        className="shrink-0 whitespace-nowrap"
        aria-pressed={foco}
        onClick={onFoco}
      >
        {foco ? "Sair do foco" : "Modo foco"}
      </Button>
      {foco ? null : <PersonalizarBlocosButton customizing={customizing} onToggle={onCustomizar} />}
    </div>
  );
}

const BLOCOS_DO_FOCO = new Set<MyDayBlock>(["briefing", "agenda"]);

export function TodayPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<TodayOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [foco, setFoco] = useState(false);
  const { user: usuarioDaSessao } = useUsuarioDaSessao();
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [digestPrefs, setDigestPrefs] = useState<DigestPreferencesDto | null>(null);
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);

  usePageChrome({
    subtitle: formatMeuDiaSubtitle(data),
    actions: data ? (
      <AcoesDoMeuDia
        foco={foco}
        onFoco={() => {
          setCustomizing(false);
          setFoco((atual) => !atual);
        }}
        customizing={customizing}
        onCustomizar={() => setCustomizing((current) => !current)}
      />
    ) : undefined,
  });

  const load = useCallback(async () => {
    return buscarMeuDia();
  }, []);

  const reload = useCallback(() => {
    load()
      .then(setData)
      .catch(() => undefined);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((overview) => {
        if (!cancelled) setData(overview);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(mensagemDeCarregamento(err, "o Meu Dia"));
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
  const isVisible = (block: MyDayBlock) =>
    !hidden.has(block) && (!foco || BLOCOS_DO_FOCO.has(block));

  // Fase 7 do doc 14 — carrega sob demanda (só quando o painel de personalização abre), mesmo
  // espírito de "sem chamada extra até o usuário pedir" já aplicado ao briefing manual.
  useEffect(() => {
    if (!customizing || digestPrefs) return;
    getDigestPreferences()
      .then(setDigestPrefs)
      .catch((err) => setDigestError(mensagemDeCarregamento(err, "a preferência de digest")));
  }, [customizing, digestPrefs]);

  async function handleDigestToggle(enabled: boolean) {
    if (!digestPrefs) return;
    setDigestError(null);
    // Ligar sem canal ainda escolhido: usa e-mail (único canal disponível) — o usuário pode
    // trocar depois; nunca manda o back-end adivinhar (sempre um valor real enviado).
    const channel: DigestChannel | null = enabled ? (digestPrefs.digestChannel ?? "email") : null;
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

  /**
   * A conta saiu da fila de contas sem dono: tira a linha e diminui o total NA HORA, sem a tela
   * de carregamento. Quem chama relê o bloco em segundo plano para repor a 5ª linha.
   */
  function handleOwnerAssigned(companyId: string) {
    setData((current) => {
      const block = current?.pending.contasSemDono;
      if (!current || !block) return current;
      return {
        ...current,
        pending: {
          ...current.pending,
          contasSemDono: {
            ...block,
            total: Math.max(0, block.total - 1),
            itens: block.itens.filter((item) => item.id !== companyId),
          },
        },
      };
    });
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

  if (loading) return <SkeletonStack />;
  if (!data) {
    /*
     * Fase 8 do doc 19: era um `EmptyState` solto, sem moldura e sem cabeçalho — a rota
     * inteira sumia e o que restava não parecia mais o produto. A tela continua sem conteúdo
     * (não há o que mostrar sem o agregador), mas continua sendo a tela do Meu Dia, com o
     * cabeçalho, a moldura e um caminho de volta.
     */
    return (
      <div className={PAGE_FRAME}>
        <InlineError
          className="lg:col-span-12"
          message={error ?? "Não foi possível carregar o Meu Dia."}
          variant="banner"
          onRetry={recarregar}
        />
      </div>
    );
  }

  const { pending, commercial, focus, personalTargets, agenda, team, role, briefing, blockErrors } =
    data;
  const funnelTotal = commercial.pipelineOwned.funnel.reduce((sum, stage) => sum + stage.count, 0);
  const hasRealOrigins = commercial.originDistribution.some(
    (slice) => slice.key !== "sem_origem" && slice.value > 0,
  );
  // A chave existe só para quem atende a fila (`companies.owner.queue`). Se a leitura do bloco
  // falhou ela some, mas o erro fica em `blockErrors` — e só falha para quem atende a fila.
  const hasOwnerQueue = Boolean(pending.contasSemDono) || Boolean(blockErrors.contas_sem_dono);
  const showOwnerless = hasOwnerQueue && isVisible("contas_sem_dono");
  const pendingCount =
    (showOwnerless ? (pending.contasSemDono?.total ?? 0) : 0) +
    pending.approvals.filter((a) => !a.aguardandoDe).length +
    pending.overdueTasks.length +
    pending.overdueClosings.length +
    pending.waitingCommunications.length +
    pending.pendingOpportunityMessages.length +
    (pending.cmpcpDivergences?.length ?? 0) +
    pending.ambiguousLeads.length;

  // Feedback F1: so as linhas 4 (funil/origem/briefing) e 5 (metas/agenda) dividem espaco
  // entre blocos opcionais — o resto e `lg:col-span-12` fixo, direto no `className` de
  // cada `SectionCard` abaixo (ver `computeTodayGridSpans`, em `ui.tsx`).
  const gridSpans = computeTodayGridSpans({
    comercial: isVisible("painel_comercial"),
    briefing: isVisible("briefing"),
    metas: isVisible("metas_pessoais"),
    agenda: isVisible("agenda"),
  });

  return (
    <div className={PAGE_FRAME}>
      {/*
        A preferência de layout não é um bloco visível: quando ela falha, o Meu Dia cai no
        layout padrão e diz isso aqui em cima, em vez de fingir que o usuário nunca desligou
        nada.
      */}
      {blockErrors.preferencias ? (
        <InlineError
          className="lg:col-span-12"
          message={blockErrors.preferencias}
          variant="banner"
        />
      ) : null}
      {error ? <InlineError className="lg:col-span-12" message={error} variant="banner" /> : null}

      <div className="empty:hidden lg:col-span-12">
        <Aniversarios onAbrir={(personId) => void navigate({ to: `/app/people/${personId}` })} />
      </div>

      {customizing ? (
        <PersonalizationPanel
          isManager={role.isManager}
          hasOwnerQueue={hasOwnerQueue}
          isVisible={isVisible}
          onToggleBlock={(block, visible) => void toggleBlock(block, visible)}
          digestPrefs={digestPrefs}
          digestBusy={digestBusy}
          digestError={digestError}
          onDigestToggle={(enabled) => void handleDigestToggle(enabled)}
          onDigestChannelChange={(channel) => void handleDigestChannelChange(channel)}
        />
      ) : null}

      <PendingSection
        pending={pending}
        pendingCount={pendingCount}
        blockErrors={blockErrors}
        navigate={navigate}
        showOwnerless={showOwnerless}
        onOwnerAssigned={handleOwnerAssigned}
        onReload={reload}
      />

      {/*
        Ordem do print (F1): foco vem ANTES do painel comercial — a ordem no DOM e a
        ordem de leitura, a grade so decide largura.
      */}
      {isVisible("foco") ? (
        <FocusSection focus={focus} blockErrors={blockErrors} navigate={navigate} />
      ) : null}

      {isVisible("painel_comercial") ? (
        <CommercialPanelSection
          commercial={commercial}
          funnelTotal={funnelTotal}
          hasRealOrigins={hasRealOrigins}
          blockErrors={blockErrors}
          navigate={navigate}
          funnelClassName={gridSpans.funnelClassName}
          originClassName={gridSpans.originClassName}
        />
      ) : null}

      {isVisible("briefing") ? (
        <BriefingSection
          briefing={briefing}
          briefingBusy={briefingBusy}
          blockErrors={blockErrors}
          onGenerate={handleBriefing}
          podeGerar={temCapacidade(usuarioDaSessao, "business.write")}
          className={gridSpans.briefingClassName}
        />
      ) : null}

      {isVisible("metas_pessoais") ? (
        <PersonalTargetsSection
          personalTargets={personalTargets}
          blockErrors={blockErrors}
          onCreated={reload}
          className={gridSpans.metasClassName}
          wide={gridSpans.metasClassName === "lg:col-span-12"}
        />
      ) : null}

      {isVisible("agenda") ? (
        <AgendaSection
          agenda={agenda}
          blockErrors={blockErrors}
          navigate={navigate}
          className={gridSpans.agendaClassName}
        />
      ) : null}

      {team && isVisible("equipe") ? (
        <TeamSection team={team} blockErrors={blockErrors} navigate={navigate} />
      ) : null}
    </div>
  );
}

/**
 * Uma das quatro colunas curtas da central de pendências.
 *
 * ⚠ **Este é o vazio que NÃO ganha botão de criação**, e é uma decisão, não um esquecimento.
 * "Nenhuma tarefa vencida" é o resultado DESEJADO: oferecer "criar tarefa vencida" seria
 * absurdo, e um `EmptyState` de moldura cheia em cada uma das quatro colunas transformaria a
 * ausência de pendência — a melhor notícia da tela — no elemento mais pesado dela. A regra da
 * Fase 1 do doc 19 é: vazio que o usuário pode PREENCHER ganha ação; vazio que significa "está
 * tudo em dia" fica curto e discreto. O mesmo vale para "Onde intervir", em Equipe.
 */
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
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-page-bg px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="type-eyebrow text-text-muted">{title}</h3>
        <span className="font-sans text-xs font-semibold text-text tabular-nums">
          {items.length}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nada pendente.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {items.slice(0, 4).map((item) => (
              <li key={item.id} className="flex min-w-0 flex-col">
                <span className="truncate type-aux text-text">{item.label}</span>
                <span className="truncate font-sans type-aux text-text-muted">
                  {textoDaIA(item.detail)}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onOpen}
            className="-my-1 self-start py-1 font-sans text-xs font-medium text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Ver todos
          </button>
        </>
      )}
    </div>
  );
}
