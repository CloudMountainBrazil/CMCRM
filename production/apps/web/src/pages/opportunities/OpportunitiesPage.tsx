import { celula } from "../../shared/celula.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { TrocarResponsavelDialog } from "../../shared/TrocarResponsavelDialog.js";
import { podeTrocarResponsavel, useShellData } from "../../shell/useSession.js";
import { avisoDeEscopoProprio } from "../../shell/escopoProprio.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { formatarTotaisPorMoeda, somarPorMoeda } from "../../shared/currency.js";
import {
  useEffect,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { usePodeEscrever, useTemCapacidade } from "../../shared/permissao.js";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
/*
 * Fase 2-B do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): drag-and-drop direto de
 * `@dnd-kit`, não mais via `KanbanBoard` do pacote de componentes compartilhado — mesmo motivo
 * e mesma técnica de `InfoPopover.tsx` nesta pasta (que já importa `radix-ui` direto): o pacote
 * está sendo aposentado tela a tela, e esta é a primeira a sair. `@dnd-kit/core`/
 * `@dnd-kit/utilities` entraram como dependência direta de `apps/web`, nas mesmas versões que
 * o pacote compartilhado usava.
 */
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  DragOverlay,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { ApiError, apiGet } from "../../api/client.js";
import { getPipelineRisk } from "../../api/analytics.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  CustomFieldFilterValueInput,
  useCustomFieldDefinitions,
} from "../../shared/CustomFieldsSection.js";
import {
  listOpportunities,
  moveOpportunityStage,
  type MoveOpportunityStagePayload,
  type OpportunityListItemDto,
} from "../../api/opportunities.js";
import {
  listPipelines,
  type PipelineDto,
  type PipelineStageDto,
  type PipelineStageTone,
} from "../../api/pipelines.js";
import { listVerticals } from "../../api/verticals.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { nomeNoCatalogo, resumoDaVertical } from "../../shared/vertical.js";
import { SEM_FILTRO_DE_VERTICAL, VerticalFilter } from "../../shared/VerticalFilter.js";
import { CreateOpportunityDialog } from "./CreateOpportunityDialog.js";
import { InfoPopover, InfoPopoverField } from "./InfoPopover.js";
import { OpportunityCardContent } from "./OpportunityCard.js";
import { OpportunityQuickView } from "./OpportunityQuickView.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  dadosDaData,
  formatCloseDate,
  formatCurrencyBRL,
  initialCloseDateValue,
  missingEntryRequirements,
  opportunityRiskLevel,
  opportunityValueNumber,
  outcomeBadge,
} from "./format.js";
import { formatDiaDaVenda } from "./DataDaVenda.js";
import { MudancaDeEtapaDialog } from "./MudancaDeEtapaDialog.js";
import { formatCount, formatPercentFromRatio } from "../../shared/number.js";
import { cartoes } from "../../shared/cartoes.js";

type OpportunityView = "kanban" | "tabela";

/**
 * doc 19 Fase 6 (leva 1) — a faixa sai da lista **já carregada**, como em Pessoas (§5.0.7).
 *
 * `emRisco` NÃO reusa mais `opportunityRiskLevel` local (achado CMCRM-013: essa heurística de
 * dois sinais divergia da regra ponderada do servidor que Relatórios mostra, risco-assessment.ts
 * — a mesma rotulagem "Em risco" chegava a números diferentes em cada tela). Agora recebe
 * `emRiscoServidor`, contado por `assessOpportunityRisk` via `GET /analytics/pipeline-risk`
 * (`risky.items.length`), a mesma chamada que alimenta o `StatTile` "Negócios em risco" de
 * Relatórios — ambas as telas leem o mesmo número. `semProximaAcao` conta só entre as
 * ABERTAS — cobrar próxima ação de negócio ganho ou perdido não significa nada.
 */
function resumirCarteiraDeNegocios(
  opportunities: OpportunityListItemDto[],
  emRiscoServidor: ReadonlyMap<string, string>,
) {
  const abertas = opportunities.filter((opportunity) => opportunity.stageType === "aberta");
  return {
    total: opportunities.length,
    abertas: abertas.length,
    // CRM-FINAL4: sem câmbio no produto, o valor aberto é um total POR MOEDA, nunca a soma delas.
    valorAbertoPorMoeda: somarPorMoeda(
      abertas,
      (opportunity) => opportunityValueNumber(opportunity),
      (opportunity) => opportunity.currency,
    ),
    // CRM-FINAL1 D6: numerador e denominador saem da MESMA lista (a que a tela mostra, já com os
    // filtros): "em risco" é a interseção do que o servidor marcou com as abertas daqui, por
    // construção nunca acima de 100%. Antes era a contagem do funil inteiro sobre as abertas
    // filtradas ("19 de 4 abertas" = 475%).
    emRisco: abertas.filter((opportunity) => emRiscoServidor.has(opportunity.id)).length,
    // Quando quase tudo tem algum alerta, é este que diz por onde começar.
    riscoGrave: abertas.filter((opportunity) =>
      ["critico", "alto"].includes(emRiscoServidor.get(opportunity.id) ?? ""),
    ).length,
    semProximaAcao: abertas.filter((opportunity) => !opportunity.nextAction?.trim()).length,
  };
}

interface PendingValidation {
  opportunityId: string;
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
  justification?: string;
}

/*
 * Tipos do Kanban, antes exportados pelo pacote compartilhado (`KanbanCardData`/`KanbanColumn`)
 * — ficam locais à página agora que o quadro é montado aqui (Fase 2-B).
 */
type KanbanColumnTone = "default" | "success" | "danger";

interface KanbanColumn {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  tone?: KanbanColumnTone;
}

interface OpportunityKanbanCard {
  id: string;
  columnId: string;
  opportunity: OpportunityListItemDto;
}

/** Variante do selo local — equivalente a `BadgeVariant` do pacote compartilhado, sem importar de lá. */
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

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

const ALL_FILTER = "todos";

/** R4-3-010: o recorte que o funil manda pela URL; a lista mostra a mesma seleção da barra. */
function readRecorteDaUrl() {
  const p = new URLSearchParams(window.location.search);
  const etapa = p.get("etapa");
  if (!etapa) return null;
  return {
    etapa,
    moeda: p.get("moeda"),
    situacao: p.get("situacao"),
    tipo: p.get("tipo"),
  };
}

function noRecorte(
  o: OpportunityListItemDto,
  recorte: ReturnType<typeof readRecorteDaUrl>,
): boolean {
  if (!recorte) return true;
  return (
    o.stageId === recorte.etapa &&
    (!recorte.moeda || o.currency.toUpperCase() === recorte.moeda) &&
    (!recorte.situacao || o.status === recorte.situacao) &&
    (!recorte.tipo || o.dealType === recorte.tipo)
  );
}

/** Tira o recorte da URL para que recarregar não o traga de volta. */
function limparRecorteDaUrl() {
  const url = new URL(window.location.href);
  for (const chave of ["etapa", "moeda", "situacao", "tipo", "responsavel"]) {
    url.searchParams.delete(chave);
  }
  window.history.replaceState(window.history.state, "", url);
}

function readResponsavelDaUrl() {
  return new URLSearchParams(window.location.search).get("responsavel") ?? ALL_FILTER;
}

function readQueryFromUrl(): string {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}

function readViewFromUrl(): OpportunityView {
  return new URLSearchParams(window.location.search).get("view") === "tabela" ? "tabela" : "kanban";
}

/*
 * Shine Border (magicui.design/docs/components/shine-border, código real colado
 * pelo proprietário do produto) — cor por `tone` REAL da etapa (mesmo campo que já
 * decide o `tone` da coluna do Kanban), não por nome da etapa (frágil a rename).
 * "Colorida" nas etapas abertas usa os 3 tons exatos do exemplo "colorful" real do
 * componente (`magicui.design/r/shine-border.json`), não inventados aqui — só
 * Ganha/Perdida usam os tokens semânticos reais do tema (--success/--danger),
 * que já se adaptam sozinhos aos dois temas.
 */
const SHINE_COLORFUL = ["#A07CFE", "#FE8FB5", "#FFBE7B"];
function shineColorForTone(tone: PipelineStageTone): string | string[] {
  if (tone === "success") return "var(--success)";
  if (tone === "danger") return "var(--danger)";
  return SHINE_COLORFUL;
}

/*
 * Mesma ideia acima, mas para o CONTORNO DA COLUNA (`KanbanColumnTone`, já achatado para
 * "default"/"success"/"danger" antes de chegar aqui) — era `toneShineColor`/`toneHeadClasses`
 * dentro do `Kanban.tsx` do pacote compartilhado; vira local porque o quadro agora é montado
 * nesta página. Efeito distinto do shine do CARD (`shineColorForTone` acima): um pinta a
 * coluna, o outro pinta cada cartão por etapa real — os dois convivem, como já conviviam
 * antes da Fase 2-B.
 */
const kanbanColumnToneHeadClasses: Record<KanbanColumnTone, string> = {
  default: "border-t-2 border-t-transparent",
  success: "border-t-2 border-t-success",
  danger: "border-t-2 border-t-danger",
};
const kanbanColumnToneShineColor: Record<KanbanColumnTone, string | string[]> = {
  default: SHINE_COLORFUL,
  success: "var(--success)",
  danger: "var(--danger)",
};

/*
 * Adaptado do `ShineBorder` do magicui.design (registry oficial,
 * `https://magicui.design/r/shine-border.json`), mesma cópia que já vivia no pacote
 * compartilhado — fica local à página porque ela deixou de importá-lo (Fase 2-B). Gradiente radial
 * mascarado que desenha só o anel da borda, não o card inteiro. `prefers-reduced-motion` já é
 * tratado globalmente em `styles.css`, sem precisar de tratamento próprio aqui.
 */
function ShineBorder({ shineColor }: { shineColor: string | string[] }) {
  return (
    <div
      style={
        {
          "--border-width": "1px",
          "--duration": "14s",
          backgroundImage: `radial-gradient(transparent,transparent, ${
            Array.isArray(shineColor) ? shineColor.join(",") : shineColor
          },transparent,transparent)`,
          backgroundSize: "300% 300%",
          mask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
          padding: "var(--border-width)",
        } as CSSProperties
      }
      className="ds-shine pointer-events-none absolute inset-0 size-full rounded-[inherit]"
    />
  );
}

/**
 * Coluna do Kanban (reimplementação local do `KanbanColumnView` do pacote compartilhado,
 * `Kanban.tsx`, Fase 2-B). `useDroppable` marca o alvo do drag; o destaque de "pode soltar aqui" usa o mesmo
 * token `bg-mist` que o resto do produto já usa para hover/seleção suave.
 */
function KanbanColumnView({
  column,
  cards,
  onMove,
  renderCard,
}: {
  column: KanbanColumn;
  cards: OpportunityKanbanCard[];
  onMove: (card: OpportunityKanbanCard, offset: number) => void;
  renderCard: (card: OpportunityKanbanCard) => ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const tone = column.tone ?? "default";

  return (
    <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-neutral-50">
      <ShineBorder shineColor={kanbanColumnToneShineColor[tone]} />
      <div
        className={`flex flex-col gap-0.5 rounded-t-lg px-2.5 py-2 ${kanbanColumnToneHeadClasses[tone]}`}
      >
        <span className="font-sans text-xs font-semibold text-text">{column.title}</span>
        <span className="font-sans type-aux text-text-muted">{column.meta ?? cards.length}</span>
      </div>
      <div
        ref={setNodeRef}
        className={`flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto p-2 ${isOver ? "bg-mist" : ""}`}
      >
        {cards.map((card) => (
          <KanbanCardView key={card.id} card={card} onMove={onMove}>
            {renderCard(card)}
          </KanbanCardView>
        ))}
      </div>
    </div>
  );
}

/**
 * Cartão arrastável (reimplementação local do `KanbanCardView` do pacote compartilhado,
 * `Kanban.tsx`, Fase 2-B). A alternativa por teclado (setas esquerda/direita com o card focado) é a mesma
 * exigência do doc 05 §12 que já vivia no componente removido — não usa o sensor de teclado do
 * `@dnd-kit`, cuja heurística de coordenadas por pixel não mapeia bem para colunas discretas.
 */
function KanbanCardView({
  card,
  onMove,
  children,
}: {
  card: OpportunityKanbanCard;
  onMove: (card: OpportunityKanbanCard, offset: number) => void;
  children: ReactNode;
}) {
  // CRM-AUD2: mover de etapa exige `business.write` — quem só lê não arrasta nem usa as setas.
  const podeEscrever = usePodeEscrever();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    disabled: !podeEscrever,
  });
  const label = `${card.opportunity.name}, ${card.opportunity.companyName}, ${formatCurrencyBRL(opportunityValueNumber(card.opportunity), card.opportunity.currency)}`;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!podeEscrever) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onMove(card, 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onMove(card, -1);
    }
  }

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      tabIndex={0}
      data-cartao={card.id}
      role="group"
      aria-roledescription="cartão do quadro Kanban, use as setas esquerda e direita para mover entre colunas"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={`relative cursor-grab overflow-hidden rounded-md border border-border bg-surface p-2.5 shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent select-none [-webkit-touch-callout:none] ${isDragging ? "opacity-40" : ""}`}
    >
      {children}
    </div>
  );
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc34 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function OpportunitiesPage() {
  const podeEscrever = usePodeEscrever();
  const usuario = useShellData().user;
  const escrita = useEscritaBloqueada();
  /** Linhas marcadas na tabela, para trocar o responsável de várias de uma vez. */
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  /** `GET /analytics/pipeline-risk` exige `reports.view`: sem ela a faixa nem pede (sem 403 no console). */
  const podeVerPelaCasca = useTemCapacidade("reports.view");
  // A casca só entrega a permissão depois de TODAS as chamadas da barra e do desenho da lista, e a
  // análise de risco saía segundos atrasada. `/session` em andamento é o mesmo pedido da casca.
  const [podeVerPelaSessao, setPodeVerPelaSessao] = useState(false);
  useEffect(() => {
    apiGet<{ user?: { capabilities?: string[] } | null }>("/session").then(
      (sessao) =>
        setPodeVerPelaSessao(Boolean(sessao?.user?.capabilities?.includes("reports.view"))),
      () => {
        /* sem sessão legível vale o que a casca disser */
      },
    );
  }, []);
  const podeVerRelatorios = podeVerPelaCasca || podeVerPelaSessao;
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false);
  const [opportunities, setOpportunities] = useState<OpportunityListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Depois da primeira carga, buscar de novo não troca a tela por esqueleto (a busca perdia o foco). */
  const [jaCarregou, setJaCarregou] = useState(false);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar funil vazio */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(readQueryFromUrl);
  const [ownerFilter, setOwnerFilter] = useState(readResponsavelDaUrl);
  const [recorte, setRecorte] = useState(readRecorteDaUrl);
  /** U-CRMB-22-LISTA (dono 09/11/2026) — coluna/filtro de lista por campo personalizado. */
  const customFieldDefinitions = useCustomFieldDefinitions("opportunity");
  const [customFieldFilterId, setCustomFieldFilterId] = useState("");
  const [customFieldFilterValue, setCustomFieldFilterValue] = useState("");
  const catalogo = useAsyncData(listVerticals, []);
  const [verticalFilter, setVerticalFilter] = useState(SEM_FILTRO_DE_VERTICAL);
  const [view, setView] = useState<OpportunityView>(readViewFromUrl);
  const [quickViewOpportunityId, setQuickViewOpportunityId] = useState<string | null>(null);
  /** Cartão do kanban ou linha da tabela que abriu o popup — o foco volta para cá ao fechar. */
  const quickViewTriggerRef = useRef<HTMLElement | null>(null);
  const [pendingValidation, setPendingValidation] = useState<PendingValidation | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [enviandoMudanca, setEnviandoMudanca] = useState(false);
  const [tentouSalvar, setTentouSalvar] = useState(false);
  /** Cartão que recebe o foco de volta depois de mudar de coluna ou de fechar a janela. */
  const cartaoAFocarRef = useRef<string | null>(null);
  /** Cartão que está sendo arrastado: desenhado solto, acompanhando o cursor. */
  const [arrastandoId, setArrastandoId] = useState<string | null>(null);
  useEffect(() => {
    const id = cartaoAFocarRef.current;
    if (!id || pendingValidation) return;
    const cartao = [...document.querySelectorAll<HTMLElement>("[data-cartao]")].find(
      (elemento) => elemento.dataset.cartao === id,
    );
    if (!cartao) return;
    cartaoAFocarRef.current = null;
    cartao.focus();
  });
  /** CMCRM-013: mesma contagem que Relatórios mostra em "Negócios em risco" — ver comentário de `resumirCarteiraDeNegocios`. */
  const [emRiscoServidor, setEmRiscoServidor] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    if (!podeVerRelatorios) return undefined;
    let cancelled = false;
    getPipelineRisk().then(
      (data) => {
        if (!cancelled)
          setEmRiscoServidor(new Map(data.items.map((item) => [item.id, item.severity])));
      },
      () => {
        /* silencioso: faixa cai para 0 em vez de quebrar a tela por uma métrica secundária */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [podeVerRelatorios]);

  useEffect(() => {
    listPipelines().then(
      (data) => {
        setPipelines(data);
        setPipelinesLoaded(true);
      },
      (erro: unknown) => {
        /*
         * O gate de render exige `pipelinesLoaded`; sem marcar o fim da tentativa aqui, uma
         * falha em `/pipelines` deixava a tela em esqueleto mesmo com as oportunidades já
         * carregadas — duas fontes, um gate só.
         */
        setErroDeCarregamento(mensagemDeCarregamento(erro, "os pipelines"));
        setPipelinesLoaded(true);
      },
    );
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`/`EconomicGroupsPage.tsx`/`CompanySearchField.tsx`: busca real
   * debounced em 250ms.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listOpportunities(
        searchQuery,
        undefined,
        customFieldFilterId || undefined,
        customFieldFilterValue || undefined,
        verticalFilter,
      ).then(
        (data) => {
          if (cancelled) return;
          setOpportunities(data);
          setJaCarregou(true);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as oportunidades"));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, customFieldFilterId, customFieldFilterValue, verticalFilter]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (searchQuery) url.searchParams.set("q", searchQuery);
    else url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
  }, [searchQuery]);

  function setViewAndUrl(nextView: OpportunityView) {
    setView(nextView);
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextView);
    window.history.replaceState(window.history.state, "", url);
  }

  const defaultPipeline = pipelines.find((pipeline) => pipeline.isDefault) ?? pipelines[0];
  const stages: PipelineStageDto[] = defaultPipeline
    ? [...defaultPipeline.stages].sort((a, b) => a.order - b.order)
    : [];
  const allStages: PipelineStageDto[] = pipelines.flatMap((pipeline) => pipeline.stages);
  const stageById = (stageId: string) => allStages.find((stage) => stage.id === stageId);

  const ownerOptions = Array.from(
    new Map(
      opportunities
        .filter((opportunity) => opportunity.ownerUserId)
        .map(
          (opportunity) =>
            [
              opportunity.ownerUserId as string,
              opportunity.ownerName ?? (opportunity.ownerUserId as string),
            ] as [string, string],
        ),
    ).entries(),
  );

  const filteredOpportunities = opportunities.filter(
    (opportunity) =>
      (ownerFilter === ALL_FILTER || opportunity.ownerUserId === ownerFilter) &&
      noRecorte(opportunity, recorte),
  );

  const filtersActive =
    ownerFilter !== ALL_FILTER ||
    recorte !== null ||
    customFieldFilterId !== "" ||
    verticalFilter.verticalId !== "";

  function clearFilters() {
    setSearchQuery("");
    setOwnerFilter(ALL_FILTER);
    setRecorte(null);
    limparRecorteDaUrl();
    setCustomFieldFilterId("");
    setCustomFieldFilterValue("");
    setVerticalFilter(SEM_FILTRO_DE_VERTICAL);
  }

  function replaceOpportunity(updated: OpportunityListItemDto) {
    setOpportunities((current) =>
      current.map((opportunity) => (opportunity.id === updated.id ? updated : opportunity)),
    );
  }

  function addOpportunity(created: OpportunityListItemDto) {
    setOpportunities((current) => [created, ...current]);
  }

  async function attemptMove(
    opportunityId: string,
    stageId: string,
    extra: Omit<MoveOpportunityStagePayload, "stageId">,
  ): Promise<boolean> {
    try {
      const updated = await moveOpportunityStage(opportunityId, { stageId, ...extra });
      replaceOpportunity(updated);
      setMoveError(null);
      cartaoAFocarRef.current = opportunityId;
      return true;
    } catch (err) {
      setMoveError(
        err instanceof ApiError ? err.message : "Não foi possível mover a oportunidade.",
      );
      return false;
    }
  }

  function handleCardMove(opportunityId: string, toStageId: string) {
    if (!podeEscrever) return;
    const opportunity = opportunities.find((candidate) => candidate.id === opportunityId);
    const stage = stageById(toStageId);
    if (!opportunity || !stage || opportunity.stageId === toStageId) return;
    const missing = missingEntryRequirements(opportunity, stage);
    if (missing.length > 0) {
      setMoveError(null);
      setTentouSalvar(false);
      setPendingValidation({
        opportunityId,
        targetStageId: toStageId,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: initialCloseDateValue(
          opportunity.expectedCloseDate,
          stage,
          opportunity.status,
        ),
        outcomeReason: "",
      });
      return;
    }
    void attemptMove(opportunityId, toStageId, {});
  }

  function fecharValidacao() {
    cartaoAFocarRef.current = pendingValidation?.opportunityId ?? null;
    setMoveError(null);
    setPendingValidation(null);
  }

  /** Equivalente a `handleDragEnd` do `KanbanBoard` removido: só o `DndContext` chama isto. */
  function handleDragEnd(event: DragEndEvent) {
    setArrastandoId(null);
    const overId = event.over?.id;
    if (!overId) return;
    const targetColumn = stages.find((stage) => stage.id === overId);
    if (!targetColumn) return;
    handleCardMove(String(event.active.id), targetColumn.id);
  }

  /** Alternativa por teclado (setas) — equivalente a `moveByOffset` do `KanbanBoard` removido. */
  function moveByOffset(card: OpportunityKanbanCard, offset: number) {
    const currentIndex = stages.findIndex((stage) => stage.id === card.columnId);
    const nextIndex = currentIndex + offset;
    const nextStage = stages[nextIndex];
    if (currentIndex < 0 || nextIndex < 0 || !nextStage) return;
    handleCardMove(card.id, nextStage.id);
  }

  // Mouse arrasta ao mover; toque só depois de segurar, para o dedo continuar rolando o quadro.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  /**
   * CMCRM-028: sem isto, o dnd-kit anuncia em inglês com o UUID do item
   * ("Picked up draggable item opp-id."). Troca pelo nome do negócio e da etapa.
   */
  const dragAnnouncements: Announcements = {
    onDragStart({ active }) {
      const opportunity = opportunities.find((candidate) => candidate.id === active.id);
      return opportunity ? `Arrastando o negócio ${opportunity.name}.` : undefined;
    },
    onDragOver({ active, over }) {
      const opportunity = opportunities.find((candidate) => candidate.id === active.id);
      const stage = over ? stageById(String(over.id)) : null;
      if (!opportunity || !stage) return undefined;
      return `${opportunity.name} está sobre a etapa ${stage.name}.`;
    },
    onDragEnd({ active, over }) {
      const opportunity = opportunities.find((candidate) => candidate.id === active.id);
      if (!opportunity) return undefined;
      const stage = over ? stageById(String(over.id)) : null;
      return stage
        ? `${opportunity.name} foi movido para a etapa ${stage.name}.`
        : `${opportunity.name} foi solto fora de uma etapa válida.`;
    },
    onDragCancel({ active }) {
      const opportunity = opportunities.find((candidate) => candidate.id === active.id);
      return opportunity ? `Movimentação de ${opportunity.name} cancelada.` : undefined;
    },
  };

  async function submitValidation() {
    if (!pendingValidation) return;
    const stage = stageById(pendingValidation.targetStageId);
    if (!stage) return;
    setTentouSalvar(true);
    const payload: Omit<MoveOpportunityStagePayload, "stageId"> = {};
    if (stage.requiresNextAction) {
      if (!pendingValidation.nextAction.trim()) return;
      payload.nextAction = pendingValidation.nextAction.trim();
    }
    const data = dadosDaData(
      stage,
      opportunities.find((o) => o.id === pendingValidation.opportunityId)?.status,
      pendingValidation.expectedCloseDate,
      pendingValidation.justification,
    );
    if (!data) return;
    Object.assign(payload, data);
    if (stage.type === "perdida") {
      if (!pendingValidation.outcomeReason.trim()) return;
      payload.outcomeReason = pendingValidation.outcomeReason.trim();
    }
    if (enviandoMudanca) return;
    setEnviandoMudanca(true);
    const success = await attemptMove(pendingValidation.opportunityId, stage.id, payload);
    setEnviandoMudanca(false);
    if (success) setPendingValidation(null);
  }

  const quickViewOpportunity =
    opportunities.find((opportunity) => opportunity.id === quickViewOpportunityId) ?? null;

  const arrastando = opportunities.find((opportunity) => opportunity.id === arrastandoId);

  const kanbanColumns: KanbanColumn[] = stages.map((stage) => {
    const cardsInStage = filteredOpportunities.filter(
      (opportunity) => opportunity.stageId === stage.id,
    );
    // CRM-FINAL4: o total da coluna é por moeda; sem câmbio, nunca a soma de moedas diferentes.
    const totalValue = somarPorMoeda(
      cardsInStage,
      (opportunity) => opportunityValueNumber(opportunity),
      (opportunity) => opportunity.currency,
    );
    return {
      id: stage.id,
      title: stage.name,
      tone: stage.tone === "success" ? "success" : stage.tone === "danger" ? "danger" : "default",
      meta: `${formatarTotaisPorMoeda(totalValue)} · ${cardsInStage.length}`,
    };
  });

  const kanbanCards: OpportunityKanbanCard[] = filteredOpportunities.map((opportunity) => ({
    id: opportunity.id,
    columnId: opportunity.stageId,
    opportunity,
  }));

  /**
   * O conteúdo de cada cartão do Kanban — shine por `tone` REAL da etapa (não o `tone` já
   * achatado da coluna) + o card clicável, igual ao `renderCard` que a página antes passava
   * ao `KanbanBoard`. Fica como função (não componente) e desce como prop para
   * `KanbanColumnView`, que não tem acesso a este closure (`stageById`/`setQuickViewOpportunityId`
   * vivem aqui, em `OpportunitiesPage`).
   */
  function renderKanbanCard(card: OpportunityKanbanCard): ReactNode {
    const stageTone: PipelineStageTone = stageById(card.columnId)?.tone ?? null;
    return (
      <>
        <ShineBorder shineColor={shineColorForTone(stageTone)} />
        <div
          role="button"
          tabIndex={0}
          onClick={(event) => {
            quickViewTriggerRef.current = event.currentTarget;
            setQuickViewOpportunityId(card.opportunity.id);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            quickViewTriggerRef.current = event.currentTarget;
            setQuickViewOpportunityId(card.opportunity.id);
          }}
          className="cursor-pointer rounded-[inherit] transition-colors hover:bg-mist"
        >
          <OpportunityCardContent
            opportunity={card.opportunity}
            riskLevel={opportunityRiskLevel(card.opportunity)}
          />
        </div>
      </>
    );
  }

  interface OpportunityRow {
    opportunity: OpportunityListItemDto;
  }

  const rows: OpportunityRow[] = filteredOpportunities.map((opportunity) => ({ opportunity }));

  const carteira = resumirCarteiraDeNegocios(filteredOpportunities, emRiscoServidor);
  const proporcaoDeAbertas = (parte: number) =>
    carteira.abertas === 0 ? 0 : parte / carteira.abertas;

  /** U-CRMB-22-LISTA (dono 09/11/2026) — uma coluna por campo `showInList`, valor já formatado em label pelo backend (`loadCustomFieldListColumns`). */
  const customFieldListColumns: ColumnDef<OpportunityRow>[] = (customFieldDefinitions ?? [])
    .filter((definition) => definition.showInList)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((definition) => ({
      id: `custom:${definition.id}`,
      header: definition.label,
      accessorFn: (row) => row.opportunity.customFields[definition.id] ?? "—",
    }));

  const columns: ColumnDef<OpportunityRow>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (row) => row.opportunity.name,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <button
            type="button"
            className="text-left font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={(event) => {
              event.stopPropagation();
              quickViewTriggerRef.current = event.currentTarget;
              setQuickViewOpportunityId(row.original.opportunity.id);
            }}
          >
            {row.original.opportunity.name}
          </button>
          <span className="type-aux text-text-muted">{row.original.opportunity.companyName}</span>
        </span>
      ),
    },
    {
      id: "vertical",
      header: "Vertical",
      accessorFn: (row) => resumoDaVertical(row.opportunity) ?? "",
      cell: ({ row }) => <VerticalCell opportunity={row.original.opportunity} />,
    },
    {
      id: "etapa",
      header: "Etapa",
      accessorFn: (row) => row.opportunity.stageName,
      cell: ({ row }) => {
        const badge = outcomeBadge(row.original.opportunity);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span>{row.original.opportunity.stageName}</span>
        );
      },
    },
    {
      id: "responsavel",
      header: "Responsável",
      accessorFn: (row) => row.opportunity.ownerName ?? "—",
    },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (row) => opportunityValueNumber(row.opportunity),
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
    {
      id: "fechamento",
      header: "Fechamento",
      accessorFn: (row) => row.opportunity.expectedCloseDate ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">
          {row.original.opportunity.status === "ganha"
            ? formatDiaDaVenda(row.original.opportunity.saleClosedAt)
            : formatCloseDate(row.original.opportunity.expectedCloseDate)}
        </span>
      ),
    },
    {
      id: "proxima",
      header: "Próxima ação",
      accessorFn: (row) => row.opportunity.nextAction ?? row.opportunity.outcomeReason ?? "—",
    },
    {
      id: "risco",
      header: "Risco",
      accessorFn: (row) => opportunityRiskLevel(row.opportunity),
      cell: ({ row }) => {
        const risk = opportunityRiskLevel(row.original.opportunity);
        const badge = (
          <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[risk]}>
            {OPPORTUNITY_RISK_LABEL[risk]}
          </Badge>
        );
        if (risk === "none") return badge;
        return (
          <InfoPopover
            trigger={
              <button type="button" onClick={(event) => event.stopPropagation()}>
                {badge}
              </button>
            }
            triggerLabel={`Ver risco de ${row.original.opportunity.name}`}
          >
            <InfoPopoverField
              label="Risco"
              text={
                textoDaIA((row.original.opportunity.risks ?? []).join(" · ")) ||
                "Nenhum risco detalhado registrado."
              }
            />
          </InfoPopover>
        );
      },
    },
    ...customFieldListColumns,
  ];

  const trocaveis = podeEscrever
    ? filteredOpportunities.filter(
        (o) => o.status === "aberta" && podeTrocarResponsavel(usuario, o),
      )
    : [];
  const selecionados = trocaveis.filter((o) => marcados.has(o.id));
  const idsTrocaveis = new Set(trocaveis.map((o) => o.id));
  if (trocaveis.length > 0) {
    columns.unshift({
      id: "selecionar",
      enableSorting: false,
      header: () => (
        <input
          type="checkbox"
          className="h-4 w-4 accent-accent"
          aria-label="Selecionar todos os negócios da lista"
          checked={selecionados.length === trocaveis.length}
          onChange={(event) => setMarcados(event.target.checked ? idsTrocaveis : new Set())}
        />
      ),
      cell: ({ row }) => {
        const negocio = row.original.opportunity;
        if (!idsTrocaveis.has(negocio.id)) return null;
        return (
          // O clique na caixa não pode abrir o resumo do negócio (clique na linha).
          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              aria-label={`Selecionar ${negocio.name}`}
              checked={marcados.has(negocio.id)}
              onChange={(event) => {
                const proximos = new Set(marcados);
                if (event.target.checked) proximos.add(negocio.id);
                else proximos.delete(negocio.id);
                setMarcados(proximos);
              }}
            />
          </span>
        );
      },
    });
  }

  const targetStage = pendingValidation ? stageById(pendingValidation.targetStageId) : undefined;

  // O Kanban desenha só o funil padrão; os totais do topo somam todos.
  const foraDoKanban = filteredOpportunities.filter(
    (opportunity) => !stages.some((stage) => stage.id === opportunity.stageId),
  ).length;

  const contagem = opportunities.length;
  const rotuloDeContagem = contagem === 1 ? "negócio" : "negócios";

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : erroDeCarregamento && contagem === 0
        ? undefined
        : `${formatCount(contagem)} ${rotuloDeContagem}`,
    actions: (
      <>
        <div
          className="inline-flex overflow-hidden rounded-lg border border-border"
          role="group"
          aria-label="Alternar entre tabela e Kanban"
        >
          <button
            type="button"
            aria-pressed={view === "tabela"}
            onClick={() => setViewAndUrl("tabela")}
            className={` px-2.5 py-1 type-button-sm ${view === "tabela" ? "bg-accent text-accent-contrast" : "bg-surface text-text-soft hover:bg-neutral-100"}`}
          >
            Tabela
          </button>
          <button
            type="button"
            aria-pressed={view === "kanban"}
            onClick={() => setViewAndUrl("kanban")}
            className={` px-2.5 py-1 type-button-sm ${view === "kanban" ? "bg-accent text-accent-contrast" : "bg-surface text-text-soft hover:bg-neutral-100"}`}
          >
            Kanban
          </button>
        </div>
        <CreateOpportunityDialog onCreated={addOpportunity} />
      </>
    ),
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      {!jaCarregou || opportunities.length === 0 ? null : (
        <div className="flex flex-col gap-3">
          <div className="min-w-0">
            <h2 className="type-card-title text-text">Carteira de negócios</h2>
            <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">
              Onde o dinheiro está e o que ainda não tem próximo passo — calculado sobre as
              oportunidades já carregadas.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm">
              <span className="type-eyebrow text-text-muted">Negócios abertos</span>
              <span className="type-kpi text-text">{formatCount(carteira.abertas)}</span>
              <span className="type-eyebrow text-text-muted">
                de {formatCount(carteira.total)} no total
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm">
              <span className="type-eyebrow text-text-muted">
                {pipelines.length > 1 ? "Valor aberto (todos os funis)" : "Valor aberto"}
              </span>
              <span className="type-kpi text-text">
                {formatarTotaisPorMoeda(carteira.valorAbertoPorMoeda)}
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm">
              <span className="type-eyebrow text-text-muted">Em risco (com algum alerta)</span>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="type-kpi text-text">
                  {formatPercentFromRatio(proporcaoDeAbertas(carteira.emRisco))}
                </span>
                {carteira.riscoGrave > 0 ? (
                  <span className="font-sans text-xs font-semibold text-danger">
                    {formatCount(carteira.riscoGrave)} críticas ou altas
                  </span>
                ) : null}
              </div>
              <span className="type-eyebrow text-text-muted">
                {formatCount(carteira.emRisco)} de {formatCount(carteira.abertas)} abertas
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm">
              <span className="type-eyebrow text-text-muted">Sem próxima ação</span>
              <span className="type-kpi text-text">{formatCount(carteira.semProximaAcao)}</span>
              <span className="type-eyebrow text-text-muted">entre as abertas</span>
            </div>
          </div>
        </div>
      )}

      {view === "kanban" && foraDoKanban > 0 && defaultPipeline ? (
        <p className="font-sans type-aux text-text-soft">
          O Kanban mostra só o funil {defaultPipeline.name}. Negócios de outros funis:{" "}
          {formatCount(foraDoKanban)}. Eles entram nos totais acima e aparecem na Tabela.
        </p>
      ) : null}

      {moveError && !pendingValidation ? (
        <InlineError message={moveError} variant="banner" />
      ) : null}

      {(loading && !jaCarregou) || !pipelinesLoaded ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <div className="flex max-w-[420px] flex-col gap-2.5">
            <div className="skeleton-line" style={{ width: "30%" }} />
            <div className="skeleton-line" style={{ width: "70%" }} />
            <div className="skeleton-line" style={{ width: "50%" }} />
          </div>
        </div>
      ) : erroDeCarregamento && (!jaCarregou || !defaultPipeline) ? (
        <InlineError message={erroDeCarregamento} variant="banner" onRetry={recarregar} />
      ) : (
        <>
          {erroDeCarregamento ? (
            <InlineError message={erroDeCarregamento} variant="banner" />
          ) : null}
          <div className="barra-de-filtros flex flex-wrap items-center gap-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="search"
                aria-label="Buscar oportunidades"
                placeholder="Buscar oportunidade ou empresa…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 pl-7 font-sans text-xs text-text focus:border-accent"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filtrar por responsável"
                value={ownerFilter}
                onChange={(event) => setOwnerFilter(event.target.value)}
                className="h-[34px] w-44 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              >
                <option value={ALL_FILTER}>Responsável: todos</option>
                {ownerOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filtrar por campo personalizado"
                value={customFieldFilterId}
                onChange={(event) => {
                  setCustomFieldFilterId(event.target.value);
                  setCustomFieldFilterValue("");
                }}
                className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              >
                <option value="">Campo personalizado: nenhum</option>
                {(customFieldDefinitions ?? [])
                  .filter((definition) => definition.showInFilter)
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                  .map((definition) => (
                    <option key={definition.id} value={definition.id}>
                      {definition.label}
                    </option>
                  ))}
              </select>
              {customFieldFilterId
                ? (() => {
                    const definition = (customFieldDefinitions ?? []).find(
                      (candidate) => candidate.id === customFieldFilterId,
                    );
                    return definition ? (
                      <CustomFieldFilterValueInput
                        definition={definition}
                        value={customFieldFilterValue}
                        onChange={setCustomFieldFilterValue}
                      />
                    ) : null;
                  })()
                : null}
              <VerticalFilter
                verticals={catalogo.data}
                falhou={catalogo.error !== null}
                value={verticalFilter}
                onChange={setVerticalFilter}
              />
              {recorte ? (
                <span role="status" className="type-aux text-text-soft">
                  Do funil: etapa {stageById(recorte.etapa)?.name ?? "selecionada"}
                  {recorte.moeda ? `, em ${recorte.moeda}` : ""}
                  {recorte.situacao === "aberta" ? ", só abertas" : ""}
                </span>
              ) : null}
              {filtersActive ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100"
                >
                  Limpar filtros
                </button>
              ) : null}
            </div>
          </div>

          {opportunities.length === 0 &&
          !searchQuery &&
          !customFieldFilterId &&
          !verticalFilter.verticalId ? (
            <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
              <h4 className="text-xs font-semibold text-text">
                {avisoDeEscopoProprio(usuario, "as oportunidades")
                  ? "Nenhuma oportunidade sua"
                  : "Nenhuma oportunidade cadastrada ainda"}
              </h4>
              <p className="max-w-[52ch] type-aux text-text-soft">
                {avisoDeEscopoProprio(usuario, "as oportunidades") ??
                  "Oportunidades aparecem aqui assim que forem criadas ou convertidas a partir de um lead."}
              </p>
              <div className="pt-2">
                <CreateOpportunityDialog
                  onCreated={addOpportunity}
                  triggerLabel="Criar primeira oportunidade"
                />
              </div>
            </div>
          ) : filteredOpportunities.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
              <h4 className="text-xs font-semibold text-text">
                Nenhum resultado para os filtros aplicados
              </h4>
              <p className="max-w-[52ch] type-aux text-text-soft">
                Ajuste os filtros ou limpe-os para ver todos os registros.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
                >
                  Limpar filtros
                </button>
              </div>
            </div>
          ) : view === "kanban" ? (
            <DndContext
              sensors={sensors}
              onDragStart={(event) => setArrastandoId(String(event.active.id))}
              onDragEnd={handleDragEnd}
              onDragCancel={() => setArrastandoId(null)}
              accessibility={{ announcements: dragAnnouncements }}
            >
              <div
                /* U-CRMB-21 (QA F3, 09/11/2026, CMCRM-049): com minmax(140px,1fr) o quadro já
                 * excede a largura em telas estreitas e rola — mas a barra de rolagem some
                 * (overlay do sistema) e quem testou a 390px leu "colunas cortadas" por não
                 * ver como continuar. A barra abaixo fica sempre visível/explícita. */
                className="grid gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent"
                style={{
                  gridTemplateColumns: `repeat(${kanbanColumns.length}, minmax(140px, 1fr))`,
                  scrollbarWidth: "thin",
                }}
              >
                {kanbanColumns.map((column) => (
                  <KanbanColumnView
                    key={column.id}
                    column={{
                      ...column,
                      title: (
                        <span className="flex items-center gap-1">
                          <span>{column.title}</span>
                          {stageById(column.id)?.isActive === false ? (
                            <Badge variant="inactive">Desativada</Badge>
                          ) : null}
                          <InfoPopover
                            trigger={
                              <button
                                type="button"
                                /*
                                 * doc 19 Fase 7: o disco mede 14x14 e o alvo tem de medir 24x24
                                 * (WCAG 2.5.8). `before:-inset-[5px]` estende a área sensível sem
                                 * mexer no desenho — o `relative` é o que faz o pseudo-elemento se
                                 * ancorar neste botão, e não no cabeçalho da coluna.
                                 */
                                className="relative flex h-3.5 w-3.5 items-center justify-center rounded-full bg-mist type-badge text-accent before:absolute before:-inset-[5px] before:content-['']"
                              >
                                i
                              </button>
                            }
                            triggerLabel={`Definição da etapa ${column.title}`}
                          >
                            {(() => {
                              const stage = stageById(column.id);
                              if (!stage) return null;
                              if (stage.type !== "aberta") {
                                return (
                                  <InfoPopoverField
                                    label="Fase final"
                                    text={stage.exitTrigger ?? "—"}
                                  />
                                );
                              }
                              return (
                                <>
                                  <InfoPopoverField
                                    label="O que acontece"
                                    text={stage.description ?? "—"}
                                  />
                                  <InfoPopoverField
                                    label="Gatilho de saída"
                                    text={stage.exitTrigger ?? "—"}
                                  />
                                </>
                              );
                            })()}
                          </InfoPopover>
                        </span>
                      ),
                    }}
                    cards={kanbanCards.filter((card) => card.columnId === column.id)}
                    onMove={moveByOffset}
                    renderCard={renderKanbanCard}
                  />
                ))}
              </div>
              {/* Fora das colunas, que recortam o que passa da borda delas. */}
              <DragOverlay dropAnimation={null}>
                {arrastando ? (
                  <div
                    data-testid="cartao-arrastado"
                    className="cursor-grabbing rounded-md border border-accent bg-surface p-2.5 shadow-2xl"
                  >
                    <OpportunityCardContent
                      opportunity={arrastando}
                      riskLevel={opportunityRiskLevel(arrastando)}
                    />
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          ) : (
            <>
              {selecionados.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
                  <span className="font-sans type-aux text-text">
                    {selecionados.length}{" "}
                    {selecionados.length === 1 ? "negócio selecionado" : "negócios selecionados"}
                  </span>
                  <TrocarResponsavelDialog
                    negocios={selecionados}
                    trigger={
                      <button
                        type="button"
                        disabled={escrita.desabilitado}
                        title={escrita.dica}
                        className="inline-flex items-center rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Trocar responsável
                      </button>
                    }
                    onTrocado={(atualizados) => {
                      const novos = new Map(atualizados.map((o) => [o.id, o]));
                      setOpportunities((atual) => atual.map((o) => novos.get(o.id) ?? o));
                      setMarcados((atual) => new Set([...atual].filter((id) => !novos.has(id))));
                    }}
                  />
                </div>
              ) : null}
              <OpportunityTable
                columns={columns}
                rows={rows}
                onRowClick={(row, element) => {
                  quickViewTriggerRef.current = element;
                  setQuickViewOpportunityId(row.opportunity.id);
                }}
              />
            </>
          )}
        </>
      )}

      {pendingValidation && targetStage ? (
        <MudancaDeEtapaDialog
          oportunidade={
            opportunities.find((o) => o.id === pendingValidation.opportunityId)?.name ?? ""
          }
          etapa={targetStage}
          statusAtual={opportunities.find((o) => o.id === pendingValidation.opportunityId)?.status}
          dados={pendingValidation}
          erro={moveError}
          enviando={enviandoMudanca}
          tentou={tentouSalvar}
          onChange={(dados) => setPendingValidation({ ...pendingValidation, ...dados })}
          onCancelar={fecharValidacao}
          onSalvar={() => void submitValidation()}
        />
      ) : null}

      <OpportunityQuickView
        opportunity={quickViewOpportunity}
        open={quickViewOpportunity !== null}
        onOpenChange={(open) => !open && setQuickViewOpportunityId(null)}
        triggerRef={quickViewTriggerRef}
      />
    </div>
  );
}

function VerticalCell({ opportunity }: { opportunity: OpportunityListItemDto }) {
  if (!opportunity.verticalName) {
    return (
      <span className="inline-flex whitespace-nowrap rounded-full bg-warning-bg px-2.5 py-0.5 type-caption font-semibold text-warning">
        Sem vertical
      </span>
    );
  }
  return (
    <span className="flex flex-col">
      <span>{nomeNoCatalogo(opportunity.verticalName, opportunity.verticalActive)}</span>
      {opportunity.subverticalName ? (
        <span className="type-aux text-text-muted">
          {nomeNoCatalogo(opportunity.subverticalName, opportunity.subverticalActive)}
        </span>
      ) : null}
    </span>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="5.2" cy="5.2" r="4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8.2 8.2L11 11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** No cartão não há cabeçalho: estas três não se explicam sozinhas. */
const rotuloNoCartao: Record<string, string> = {
  selecionar: "Selecionar",
  fechamento: "Fechamento: ",
  proxima: "Próxima ação: ",
  risco: "Risco: ",
};

interface OpportunityRowForTable {
  opportunity: OpportunityListItemDto;
}

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`), Fase 2-B — reproduz
 * ordenação por coluna e paginação (mesmo `pageSize` que a página já passava, 20), sem o
 * `selectable`/`Checkbox` do componente original: esta página nunca usou seleção de linha.
 * Mesma densidade (`h-9`, `px-2.5`) e mesmos atributos de acessibilidade (`aria-sort`, guarda
 * de "cabeçalho sem nome não ordena" do doc 19 Fase 7, navegação por teclado na linha).
 */
function OpportunityTable({
  columns,
  rows,
  onRowClick,
}: {
  columns: ColumnDef<OpportunityRowForTable>[];
  rows: OpportunityRowForTable[];
  onRowClick: (row: OpportunityRowForTable, element: HTMLElement) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    getRowId: (row) => row.opportunity.id,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  const tableRows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        {/* Abaixo de 768px cada linha é um cartão empilhado: nada rola de lado. */}
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          <caption className="sr-only">Oportunidades</caption>
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * doc 19 Fase 7: coluna SEM rótulo não é ordenável — nenhuma coluna desta
                   * tabela está nesse caso hoje, mas a guarda é a mesma do `DataTable` removido,
                   * não um atalho que assume "aqui sempre tem nome".
                   */
                  const rotuloDoCabecalho = header.column.columnDef.header;
                  const cabecalhoTemNome =
                    typeof rotuloDoCabecalho === "string" ? rotuloDoCabecalho.trim() !== "" : true;
                  const canSort = header.column.getCanSort() && cabecalhoTemNome;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sortState === "asc"
                          ? "ascending"
                          : sortState === "desc"
                            ? "descending"
                            : "none"
                      }
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 type-th text-text-muted ${align === "right" ? "text-right" : "text-left"}`}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          /*
                           * doc 19 Fase 7: o alvo de toque é a altura do cabeçalho, não a altura
                           * da palavra (mínimo 24px, WCAG 2.5.8). `-my` anula o vão que o `h-9`
                           * do `<th>` já reserva, para o cabeçalho não crescer — só o alvo cresce.
                           */
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono text-text-muted hover:text-text ${align === "right" ? "flex-row-reverse" : ""}`}
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <SortIcon direction={sortState} />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className={cartoes.bloco}>
            {tableRows.length === 0 ? (
              <tr className={cartoes.bloco}>
                <td
                  colSpan={columns.length}
                  className={`${cartoes.bloco} px-2.5 py-6 text-center text-text-muted`}
                >
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              tableRows.map((row) => (
                // `role="row"` é o padrão implícito de `<tr>` — não sobrescrever para "button"
                // (bug real encontrado na Fase 9, doc 08): invalida a cadeia ARIA que os `<td>`
                // filhos precisam para expor `role="cell"`. `tabIndex`/`onClick`/`onKeyDown` já
                // tornam a linha operável por teclado sem precisar de `role="button"`.
                <tr
                  key={row.id}
                  tabIndex={0}
                  aria-label={`Abrir detalhes da linha ${row.index + 1}`}
                  className={`${cartoes.linha} cursor-pointer border-b border-border last:border-b-0 hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2`}
                  onClick={(event) => onRowClick(row.original, event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onRowClick(row.original, event.currentTarget);
                    }
                  }}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        data-rotulo={rotuloNoCartao[cell.column.id]}
                        className={`h-9 px-2.5 text-text ${cartoes.celula} ${align === "right" ? "text-right tabular-nums max-md:text-left" : ""}`}
                      >
                        {celula(cell)}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {total > currentPageSize ? (
        <div className="flex items-center justify-between font-sans type-aux text-text-muted">
          <span>
            {firstRow}–{lastRow} de {total}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Anterior
            </button>
            <button
              type="button"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Próxima
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  return (
    <svg
      width="8"
      height="10"
      viewBox="0 0 8 10"
      fill="none"
      aria-hidden="true"
      className="flex-shrink-0"
    >
      <path d="M4 0L7 3.5H1L4 0Z" fill="currentColor" opacity={direction === "asc" ? 1 : 0.35} />
      <path d="M4 10L1 6.5H7L4 10Z" fill="currentColor" opacity={direction === "desc" ? 1 : 0.35} />
    </svg>
  );
}
