import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  Cell,
  LabelList,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { submitProposalForApproval } from "../../api/approvals.js";
import { ApiError } from "../../api/client.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  discardProposal,
  getProposal,
  listProposalsByOpportunity,
  updateProposal,
  type ProposalDetailDto,
  type ProposalItemDto,
  type ProposalListItemDto,
  type ProposalPresalesOriginDto,
  type ProposalStatus,
} from "../../api/proposals.js";
import { CreateProposalDialog } from "./CreateProposalDialog.js";
import {
  formatarMoeda,
  rotuloDoStatusDaProposta,
  somaDasLinhasDiverge,
  valoresDeCbsIbs,
  versaoExibida,
} from "./format.js";
import { handleDownloadProposalDocument } from "./downloadProposalDocument.js";
import { ProposalItemsTable } from "./ProposalItemsTable.js";
import { formatDecimalBR } from "../../shared/number.js";
import { formatEventTimestamp } from "../../shared/datetime.js";

/*
 * Fase do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): `Badge`/`Button`/
 * `DistributionPieChart` saem de `design-system` e passam a ser locais deste arquivo, classes
 * Tailwind inline — mesma técnica já usada em `ProposalsPage.tsx` (mesma pasta) e em
 * `pages/products/ui.tsx`/`pages/reports/ui.tsx`. `DistributionPieChart` aqui é porta direta
 * da versão de `reports/ui.tsx`: mesma mecânica de pizza "pinwheel", sem reexportar entre
 * módulos de página — cada um mantém sua própria cópia, como o resto do programa já faz.
 */

type BadgeVariant = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

type ButtonVariant = "primary" | "secondary";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
};

/** Botão local — mesmo papel do `Button` do pacote compartilhado, sem o import. */
function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

const CHART_COLOR_CYCLE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

function defaultFormatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

interface DistributionSlice {
  key: string;
  label: string;
  value: number;
}

/**
 * Pizza "pinwheel" — mesma porta direta de `PieChart.tsx`/`DistributionPieChart` do pacote já
 * usada em `pages/reports/ui.tsx`. Cada fatia é um `<Pie>` independente com raio interno fixo e
 * raio externo crescente por posição na ordem ascendente de valor (mecânica real do componente
 * original, não é uma pizza comum). Legenda própria em divs, mesmo motivo documentado lá: com N
 * `<Pie>` de 1 fatia cada, a heurística nativa de `Legend` não resolve os rótulos corretamente.
 */
function DistributionPieChart({
  slices,
  formatValue = defaultFormatBRL,
}: {
  slices: DistributionSlice[];
  formatValue?: (value: number) => string;
}) {
  const total = slices.reduce((sum, d) => sum + d.value, 0);
  if (slices.length === 0 || total <= 0) return null;

  const data = slices.map((slice, index) => ({
    ...slice,
    color: CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!,
  }));

  // Ordem ascendente por valor (a menor fatia primeiro): é essa ordem que dirige o raio
  // externo crescente. `slice()` antes de `sort()` para não mutar o array recebido via prop.
  const ordenadas = data.slice().sort((a, b) => a.value - b.value);
  const innerRadius = 30;
  const baseRadius = 50;
  const sizeIncrement = 10;

  // Soma de prefixo pura (sem acumulador mutável durante o render): cada fatia começa onde a
  // anterior terminou, e o próprio array acumula o resultado em vez de uma variável reatribuída.
  const arcos = ordenadas.reduce<
    Array<{
      slice: (typeof ordenadas)[number];
      index: number;
      startAngle: number;
      endAngle: number;
    }>
  >((acc, slice, index) => {
    const startAngle = index === 0 ? 0 : acc[index - 1]!.endAngle;
    const endAngle = startAngle + (slice.value / total) * 360;
    return [...acc, { slice, index, startAngle, endAngle }];
  }, []);

  return (
    <div className="flex flex-col items-center gap-2">
      {/* `w-full` é essencial: sem ele, o wrapper `items-center` encolhe o filho flex para
         largura de conteúdo e o `aspect-square` calcula altura sobre largura 0 — o gráfico
         nunca aparece, só a legenda embaixo (achado real do pacote, mesmo motivo aqui). */}
      {/* O desenho é uma imagem com nome: sem parada de Tab sem rótulo dentro dele. */}
      <div
        role="img"
        aria-label={`Distribuição: ${data
          .map((d) => `${d.label} ${Math.round((d.value / total) * 100)}%`)
          .join(", ")}`}
        className="mx-auto aspect-square max-h-[260px] w-full max-w-[260px] [&_.recharts-text]:fill-surface"
      >
        <ResponsiveContainer width="100%" height="100%">
          <RechartsPieChart accessibilityLayer={false}>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const slice = payload[0]?.payload as DistributionSlice | undefined;
                return (
                  <div className="flex min-w-[8rem] items-center justify-between gap-3 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
                    <span className="text-text-muted">{slice?.label}</span>
                    <span className="font-mono font-medium text-text tabular-nums">
                      {formatValue(Number(slice?.value ?? 0))}
                    </span>
                  </div>
                );
              }}
            />
            {arcos.map(({ slice, index, startAngle, endAngle }) => (
              <Pie
                key={slice.key}
                rootTabIndex={-1}
                data={[slice]}
                nameKey="label"
                dataKey="value"
                innerRadius={innerRadius}
                outerRadius={baseRadius + index * sizeIncrement}
                cornerRadius={4}
                startAngle={startAngle}
                endAngle={endAngle}
              >
                <Cell fill={slice.color} />
                <LabelList
                  dataKey="value"
                  stroke="none"
                  fontSize={10}
                  fontWeight={500}
                  fill="currentColor"
                  formatter={() => `${Math.round((slice.value / total) * 100)}%`}
                />
              </Pie>
            ))}
          </RechartsPieChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {data.map((d) => (
          <span
            key={d.key}
            className="flex items-center gap-1.5 font-sans type-aux text-text-muted"
          >
            <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: d.color }} />
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

const STATUS_VARIANT: Record<ProposalStatus, BadgeVariant> = {
  rascunho: "inactive",
  aguardando_aprovacao: "warning",
  enviada: "warning",
  aceita: "success",
  recusada: "danger",
};

/**
 * Os oito estados do contrato do Pre-Sales, ditos em português.
 *
 * Existem porque `proposals.status` tem QUATRO e o mapa entre os dois perde informação de
 * propósito (F4 do doc 16): `in_approval`, `revised` e `expired` não têm equivalente no CRM, e
 * `rejected` lá é a aprovação interna recusada — não o cliente dizendo não. Mostrar os dois lado a
 * lado é o que impede a tradução de virar mentira.
 */
const STATUS_NO_PRESALES: Record<string, string> = {
  draft: "rascunho no CMPCP",
  in_approval: "em aprovação no CMPCP",
  approved: "aprovada no CMPCP",
  sent: "entregue ao CRM",
  revised: "em revisão no CMPCP",
  accepted: "aceita pelo cliente",
  rejected: "aprovação interna recusada no CMPCP",
  expired: "validade expirada",
};

function formatarBytes(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatDecimalBR(bytes / 1024, 0)} KB`;
  return `${formatDecimalBR(bytes / (1024 * 1024), 1)} MB`;
}

/**
 * A origem da proposta que veio do Pre-Sales.
 *
 * O bloco existe para dizer três coisas que a linha de cima não consegue: que a **aprovação já
 * aconteceu do outro lado** e por isso a alçada daqui não se aplica (D24); **quantos itens casaram
 * com o catálogo** e quantos entraram soltos (D23), porque um item solto não é erro e precisa
 * parecer o que é; e se o **documento já chegou**, já que ele sobe separado do registro e "sem
 * arquivo ainda" é um estado legítimo, não uma falha.
 */
function Linha({ children }: { children: ReactNode }) {
  return <span className="font-sans type-aux text-text-muted">{children}</span>;
}

/** O carimbo da aprovação já feita do outro lado — ou a ausência dele, dita em voz alta. */
function frasesDaAprovacao(origem: ProposalPresalesOriginDto): string {
  if (!origem.approvedByName && !origem.approvedAt) {
    return "Sem carimbo de aprovação final — o CMPCP não declarou quem aprovou esta versão.";
  }
  const partes = ["Aprovação final"];
  if (origem.approvedByName) partes.push(`por ${origem.approvedByName}`);
  if (origem.approvedAt) partes.push(`em ${formatEventTimestamp(origem.approvedAt)}`);
  if (origem.approvalMaxDiscountPercent !== null) {
    partes.push(`· teto de desconto de lá: ${origem.approvalMaxDiscountPercent}%`);
  }
  return `${partes.join(" ")}. A alçada de desconto do CRM não reabre esta decisão.`;
}

/** A aprovação de CADA etapa do fluxo do Pre-Sales ("etapa 1 de 2: Fulano, em ..."). */
export function frasesDasEtapas(origem: ProposalPresalesOriginDto): string[] {
  return (origem.approvals ?? []).map((etapa) => {
    const posicao =
      etapa.step === null
        ? "Etapa"
        : etapa.stepsTotal === null
          ? `Etapa ${etapa.step}`
          : `Etapa ${etapa.step} de ${etapa.stepsTotal}`;
    const papel = etapa.approverRole ? ` (${etapa.approverRole})` : "";
    const quem = etapa.approvedByName
      ? ` aprovada por ${etapa.approvedByName}${papel}`
      : ` aprovada${papel}`;
    return `${posicao}${quem} em ${formatEventTimestamp(etapa.approvedAt)}.`;
  });
}

/** Quantos itens casaram com o catálogo e quantos entraram soltos (D23) — solto não é erro. */
function fraseDoCasamento(origem: ProposalPresalesOriginDto): string {
  const casados = `${origem.itemsMatched} ${origem.itemsMatched === 1 ? "item casou" : "itens casaram"}`;
  const soltos = `${origem.itemsUnmatched} ${origem.itemsUnmatched === 1 ? "entrou solto" : "entraram soltos"}`;
  return `${casados} com o catálogo do CRM · ${soltos}. Nada é sincronizado: o item solto guarda descrição e preço próprios.`;
}

/** O documento sobe separado do registro: "declarado e ainda não recebido" é estado legítimo. */
function fraseDoDocumento(origem: ProposalPresalesOriginDto): string {
  if (!origem.documentSha256) return "Esta versão não trouxe documento.";
  if (origem.documentPendente) {
    return `Documento "${origem.documentFilename}" declarado e ainda não recebido — o arquivo sobe separado do registro.`;
  }
  const tamanho = origem.documentSizeBytes ? ` (${formatarBytes(origem.documentSizeBytes)})` : "";
  return `Documento "${origem.documentFilename}" recebido${tamanho}, conteúdo conferido.`;
}

const ROTULO_DO_TIPO: Record<string, string> = {
  commercial: "comercial",
  technical: "técnica",
  technical_commercial: "técnico-comercial",
};

function OrigemPresales({ origem }: { origem: ProposalPresalesOriginDto }) {
  const etapas = frasesDasEtapas(origem);
  return (
    <div
      data-testid="proposta-origem-presales"
      className="flex flex-col gap-1 rounded-lg border border-border bg-neutral-50 px-3 py-2.5"
    >
      <span className="font-sans text-xs font-semibold text-text">
        Entregue pelo CMPCP · versão {origem.presalesVersion} ·{" "}
        {STATUS_NO_PRESALES[origem.presalesStatus] ?? origem.presalesStatus}
      </span>
      {origem.proposalType ? (
        <Linha>
          Tipo da proposta: {ROTULO_DO_TIPO[origem.proposalType] ?? origem.proposalType}
        </Linha>
      ) : null}
      {origem.paymentTerms ? <Linha>Pagamento: {origem.paymentTerms}</Linha> : null}
      {origem.deliveryTerms ? <Linha>Entrega: {origem.deliveryTerms}</Linha> : null}
      {origem.deliveryDays != null ? (
        <Linha>
          Prazo de entrega: {origem.deliveryDays} {origem.deliveryDays === 1 ? "dia" : "dias"}
        </Linha>
      ) : null}
      {origem.commercialAssumptions ? (
        <span
          data-testid="proposta-premissas"
          className="whitespace-pre-line font-sans type-aux text-text-muted"
        >
          Premissas: {origem.commercialAssumptions}
        </span>
      ) : null}
      {origem.exclusions ? (
        <span
          data-testid="proposta-exclusoes"
          className="whitespace-pre-line font-sans type-aux text-text-muted"
        >
          Exclusões: {origem.exclusions}
        </span>
      ) : null}
      {etapas.length > 0 ? (
        <ul data-testid="proposta-etapas-aprovadas" className="flex flex-col gap-0.5">
          {etapas.map((frase) => (
            <li key={frase}>
              <Linha>{frase}</Linha>
            </li>
          ))}
        </ul>
      ) : null}
      <Linha>{frasesDaAprovacao(origem)}</Linha>
      <Linha>{fraseDoCasamento(origem)}</Linha>
      <Linha>{fraseDoDocumento(origem)}</Linha>
      {origem.link ? (
        <a
          className="font-sans type-aux text-brand-600 underline underline-offset-2"
          href={origem.link}
          target="_blank"
          rel="noreferrer noopener"
        >
          Abrir no CMPCP
        </a>
      ) : null}
    </div>
  );
}

export function proposalTotalValueNumber(
  proposal: Pick<ProposalListItemDto, "totalValue">,
): number {
  const parsed = Number(proposal.totalValue);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Líquido, CBS e IBS quando o CMPCP manda; custo e margem nunca chegam. LOTE24: com a marca, CBS e
 * IBS vêm num quadro próprio que diz se já estão no preço. Nada aqui soma valor ao total.
 */
function Tributos({
  proposta,
  itens,
}: {
  proposta: ProposalListItemDto;
  itens: ProposalItemDto[];
}) {
  const cbsIbs = proposta.ibsCbs;
  const linhas = [
    ["Líquido, sem tributos", proposta.netTotalValue],
    ["CBS", cbsIbs ? null : proposta.cbsValue],
    ["IBS", cbsIbs ? null : proposta.ibsValue],
  ].filter((l): l is [string, string] => l[1] !== null && l[1] !== undefined);
  if (!linhas.length && !cbsIbs) return null;
  return (
    <div className="flex flex-col gap-2">
      {linhas.length ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 type-aux">
          {linhas.map(([rotulo, valor]) => (
            <div key={rotulo} className="flex gap-1">
              <dt className="text-text-muted">{rotulo}:</dt>
              <dd className="font-semibold text-text">
                {formatarMoeda(Number(valor), proposta.currency)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {cbsIbs ? (
        <section
          data-testid="proposta-cbs-ibs"
          aria-label="CBS e IBS"
          className="rounded-lg border border-border bg-surface px-3 py-2 type-aux"
        >
          <p className="font-semibold text-text">{valoresDeCbsIbs(cbsIbs, proposta.currency)}</p>
          <p className="text-text-muted">
            {cbsIbs.marca === "soma ao preco"
              ? "CBS e IBS já estão incluídos no valor total. Não some de novo."
              : "CBS e IBS aparecem só como informação. Eles não estão no valor total."}
          </p>
          {somaDasLinhasDiverge(cbsIbs, itens) ? (
            <p data-testid="proposta-cbs-ibs-divergente" role="alert" className="mt-1 text-text">
              Atenção: a soma das linhas não fecha com o total de CBS e IBS informado pelo CMPCP. Os
              números aparecem como vieram; confirme com o pré-vendas.
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function formatValidUntil(iso: string | null): string {
  if (!iso) return "sem validade definida";
  return `válida até ${new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })}`;
}

export interface ProposalsPanelProps {
  opportunityId?: string;
  /**
   * Achado real desta fase: o card "Situação atual" da aba "Visão geral" lê
   * opportunity.latestProposalSummary de um useState carregado uma única vez no mount de
   * OpportunityDetailPage — sem este callback, o resumo real fica desatualizado no cliente
   * até um reload manual, mesmo o backend já tendo persistido a mudança via
   * OpportunitiesService.update. Chamado após criar uma proposta e após qualquer mudança
   * real de status.
   */
  onSummaryChanged?: () => void;
  /**
   * CRM-ENT: contador que a página da oportunidade incrementa quando o canal ao vivo avisa que algo
   * chegou do Pre-Sales (proposta, evento). Mudou, recarrega a lista e descarta os detalhes lidos.
   */
  refreshKey?: number;
}

/**
 * Aba "Propostas" real da Oportunidade 360 (Fase 8, doc 10 §3) — antes um placeholder
 * honesto (`ModuleNotBuiltYet`, apontando para esta fase); agora lista propostas reais
 * (`GET /proposals?opportunityId=`) e permite criar uma nova (`CreateProposalDialog`) e
 * avançar o status real de uma proposta existente (`PATCH /proposals/:id`) — cada mudança de
 * status atualiza `opportunities.latestProposalSummary` (cross-módulo via
 * `OpportunitiesService.update`, nunca escrita direta), refletindo também na aba "Visão
 * geral" (card "Situação atual").
 */
export function ProposalsPanel({
  opportunityId,
  onSummaryChanged,
  refreshKey = 0,
}: ProposalsPanelProps) {
  const escrita = useEscritaBloqueada();
  // CRM-AUD2: enviar/aceitar/recusar proposta exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();
  const [info, setInfo] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // CRM-L10: a proposta local aguardando a confirmação do descarte.
  const [descartando, setDescartando] = useState<string | null>(null);

  // Fase 10 (doc 12 §3) — composição de produtos por proposta (`DistributionPieChart`,
  // design-system): lista de propostas (`ProposalListItemDto`) não carrega os itens, só
  // `itemCount`/`totalValue` — os itens (produto/lineTotal) só existem no detalhe
  // (`GET /proposals/:id`, já existente, sem endpoint novo), carregado sob demanda ao expandir.
  // CRM-ENT: a proposta do Pre-Sales abre já com a tabela de itens, as condições e a aprovação à
  // vista (o dono não quer clicar para ver o que foi entregue); a do CRM continua sob demanda.
  // `aberta[id]` guarda só a escolha explícita de quem clicou.
  const [aberta, setAberta] = useState<Record<string, boolean>>({});
  // A chave leva o `refreshKey`: uma entrega nova invalida o detalhe lido antes.
  const [detailById, setDetailById] = useState<Record<string, ProposalDetailDto>>({});
  const [detailError, setDetailError] = useState<string | null>(null);
  const chaveDoDetalhe = (id: string) => `${id}@${refreshKey}`;

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — `proposals` não tem mutação local fora do fetch, então é puramente
   * derivado. `error` continua em `useState` própria (sincronizada do hook durante o
   * render) porque `handleStatusChange`/`handleSend` gravam seus próprios erros.
   */
  const proposalsQuery = useAsyncData<ProposalListItemDto[]>(async () => {
    if (!opportunityId) return [];
    try {
      return await listProposalsByOpportunity(opportunityId);
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "as propostas"), { cause: err });
    }
  }, [opportunityId, refreshKey]);
  const proposals = proposalsQuery.data ?? [];
  const loading = proposalsQuery.loading;
  const [error, setError] = useState<string | null>(null);
  const [prevProposalsQueryError, setPrevProposalsQueryError] = useState(proposalsQuery.error);
  if (proposalsQuery.error !== prevProposalsQueryError) {
    setPrevProposalsQueryError(proposalsQuery.error);
    setError(proposalsQuery.error?.message ?? null);
  }

  function refetch() {
    proposalsQuery.refetch();
  }

  const estaAberta = (proposal: ProposalListItemDto) =>
    aberta[proposal.id] ?? proposal.origin === "presales";

  async function carregarDetalhe(proposal: ProposalListItemDto) {
    const chave = chaveDoDetalhe(proposal.id);
    setDetailError(null);
    try {
      const detail = await getProposal(proposal.id);
      setDetailById((current) => ({ ...current, [chave]: detail }));
    } catch (err) {
      setDetailError(mensagemDeCarregamento(err, "a composição da proposta"));
    }
  }

  async function toggleComposition(proposal: ProposalListItemDto) {
    const abrir = !estaAberta(proposal);
    setAberta((current) => ({ ...current, [proposal.id]: abrir }));
    if (abrir && !detailById[chaveDoDetalhe(proposal.id)]) await carregarDetalhe(proposal);
  }

  // As propostas do Pre-Sales abrem sozinhas: busca o detalhe de quem ainda não tem.
  const pendentesDeDetalhe = proposals
    .filter((p) => p.origin === "presales" && estaAberta(p) && !detailById[chaveDoDetalhe(p.id)])
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    if (!pendentesDeDetalhe) return;
    let cancelado = false;
    const ids = pendentesDeDetalhe.split(",");
    for (const id of ids) {
      const chave = `${id}@${refreshKey}`;
      getProposal(id)
        .then((detail) => {
          if (!cancelado) setDetailById((current) => ({ ...current, [chave]: detail }));
        })
        .catch((err: unknown) => {
          if (!cancelado) setDetailError(mensagemDeCarregamento(err, "a composição da proposta"));
        });
    }
    return () => {
      cancelado = true;
    };
  }, [pendentesDeDetalhe, refreshKey]);

  async function advanceStatus(proposal: ProposalListItemDto, status: "aceita" | "recusada") {
    setBusyId(proposal.id);
    setError(null);
    try {
      await updateProposal(proposal.id, { status });
      refetch();
      onSummaryChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  /** CRM-L10: descarta a versão LOCAL em rascunho; os itens voltam ao rascunho da oportunidade. */
  async function descartar(proposal: ProposalListItemDto) {
    setBusyId(proposal.id);
    setError(null);
    try {
      await discardProposal(proposal.id);
      setDescartando(null);
      refetch();
      onSummaryChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível descartar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Único caminho real para enviar uma proposta (Fase 9, doc 10 §3) — nunca mais
   * `updateProposal(id, {status:"enviada"})` direto (o backend rejeita com 409 desde esta
   * fase). Dentro do limite de desconto da organização: aplica na hora, mesmo resultado
   * visível de antes. Acima do limite: cria a aprovação real (módulo `approvals`) e a
   * proposta fica "Aguardando aprovação" até a decisão real na fila `/app/approvals`.
   */
  async function submitForSending(proposal: ProposalListItemDto) {
    setBusyId(proposal.id);
    setError(null);
    try {
      const result = await submitProposalForApproval(proposal.id);
      refetch();
      onSummaryChanged?.();
      if (result.requiresApproval) {
        setInfo(
          `"Proposta v${versaoExibida(proposal)}" tem desconto acima do limite da organização — aguardando aprovação em Aprovações.`,
        );
      } else {
        setInfo(null);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  if (!opportunityId) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="font-sans type-aux text-text-muted">
          {loading
            ? "Carregando…"
            : `${proposals.length} ${proposals.length === 1 ? "proposta" : "propostas"}`}
        </span>
        <CreateProposalDialog
          opportunityId={opportunityId}
          onCreated={() => {
            refetch();
            onSummaryChanged?.();
          }}
        />
      </div>
      {error ? <InlineError message={error} /> : null}
      {info ? <p className="font-sans type-aux text-warning">{info}</p> : null}
      {loading ? (
        <p className="font-sans type-aux text-text-muted">Carregando…</p>
      ) : proposals.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">
          Nenhuma proposta criada ainda para esta oportunidade.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {/* eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc27 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio). */}
          {proposals.map((proposal) => (
            <div
              key={proposal.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text">
                  Proposta{" "}
                  <span className="type-eyebrow text-text-muted">v{versaoExibida(proposal)}</span> ·{" "}
                  {proposal.priceMissing
                    ? "sem preço"
                    : formatarMoeda(proposalTotalValueNumber(proposal), proposal.currency)}
                </span>
                <span className="flex items-center gap-1.5">
                  {proposal.origin === "presales" ? <Badge variant="inactive">CMPCP</Badge> : null}
                  {proposal.presalesDiscardedAt ? (
                    <Badge variant="inactive">
                      {proposal.origin === "presales" ? "Descartado no CMPCP" : "Descartada"}
                    </Badge>
                  ) : null}
                  <Badge variant={STATUS_VARIANT[proposal.status]}>
                    {rotuloDoStatusDaProposta(proposal)}
                  </Badge>
                </span>
              </div>
              <span className="font-sans type-aux text-text-muted">
                {proposal.itemCount} {proposal.itemCount === 1 ? "item" : "itens"} ·{" "}
                {formatValidUntil(proposal.validUntil)}
                {proposal.responsibleUserName
                  ? ` · responsável: ${proposal.responsibleUserName}`
                  : ""}
              </span>
              {/* Proposta do Pre-Sales: pagamento e entrega aparecem UMA vez, no bloco de origem. */}
              {proposal.conditions && proposal.origin !== "presales" ? (
                <span className="font-sans type-aux text-text-muted">{proposal.conditions}</span>
              ) : null}
              {proposal.status === "aguardando_aprovacao" && proposal.origin !== "presales" ? (
                <p className="font-sans type-aux text-text-muted">
                  Desconto acima do limite da organização — acompanhe a decisão na fila de
                  Aprovações.
                </p>
              ) : null}
              {proposal.origin === "presales" && proposal.documentFilename ? (
                <div className="pt-0.5">
                  <Button
                    variant="primary"
                    className="px-2.5 py-1 type-button-sm"
                    data-testid="baixar-proposta-pdf"
                    title={proposal.documentFilename}
                    onClick={() =>
                      void handleDownloadProposalDocument(proposal.id).then(
                        (msg) => msg && setError(msg),
                      )
                    }
                  >
                    Baixar proposta (PDF)
                  </Button>
                </div>
              ) : null}
              {proposal.itemCount > 1 || proposal.origin === "presales" ? (
                <div className="pt-1">
                  <Button
                    variant="secondary"
                    className="px-2.5 py-1 type-button-sm"
                    onClick={() => void toggleComposition(proposal)}
                  >
                    {estaAberta(proposal)
                      ? "Ocultar detalhe"
                      : proposal.origin === "presales"
                        ? "Ver origem e composição"
                        : "Ver composição de produtos"}
                  </Button>
                  {estaAberta(proposal) ? (
                    <div className="mt-2 rounded-lg border border-border bg-neutral-50 px-3 py-3">
                      {detailById[chaveDoDetalhe(proposal.id)] ? (
                        <div className="flex flex-col gap-3">
                          {detailById[chaveDoDetalhe(proposal.id)]!.presales ? (
                            <OrigemPresales
                              origem={detailById[chaveDoDetalhe(proposal.id)]!.presales!}
                            />
                          ) : null}
                          <Tributos
                            proposta={proposal}
                            itens={detailById[chaveDoDetalhe(proposal.id)]!.items}
                          />
                          <ProposalItemsTable
                            items={detailById[chaveDoDetalhe(proposal.id)]!.items}
                            currency={proposal.currency}
                            totalValue={proposal.totalValue}
                            semPreco={proposal.priceMissing}
                            legenda={`Itens da proposta v${versaoExibida(proposal)}`}
                            impostoIncluso={
                              detailById[chaveDoDetalhe(proposal.id)]!.presales?.taxIncluded
                            }
                          />
                          {detailById[chaveDoDetalhe(proposal.id)]!.items.length > 1 ? (
                            <DistributionPieChart
                              formatValue={(valor) => formatarMoeda(valor, proposal.currency)}
                              slices={detailById[chaveDoDetalhe(proposal.id)]!.items.map(
                                (item) => ({
                                  key: item.id,
                                  // O rótulo mostra o código que o item TROUXE quando ele não casou
                                  // com produto nenhum — sem isso, o item solto vira só uma
                                  // descrição e a informação de que havia um código se perde na tela.
                                  label:
                                    item.productName ??
                                    (item.externalCode
                                      ? `${item.externalCode} — ${item.description}`
                                      : item.description),
                                  value: Number(item.lineTotal),
                                }),
                              )}
                            />
                          ) : null}
                        </div>
                      ) : detailError ? (
                        <InlineError message={detailError} />
                      ) : (
                        <p className="font-sans type-aux text-text-muted">Carregando…</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {proposal.origin === "presales" ? (
                <p className="font-sans type-aux text-text-muted">
                  Esta proposta é mantida no CMPCP: o CRM a registra e não a edita nem a reaprova.
                  Uma mudança de preço ou de escopo vira uma versão nova lá, que chega aqui como
                  registro novo.
                </p>
              ) : podeEscrever &&
                !proposal.presalesDiscardedAt &&
                (proposal.status === "rascunho" || proposal.status === "enviada") ? (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {proposal.status === "rascunho" && descartando === proposal.id ? (
                    <>
                      <span className="font-sans type-aux text-text-muted">
                        Descartar a versão v{versaoExibida(proposal)}? Os itens voltam ao rascunho
                        da oportunidade.
                      </span>
                      <Button
                        variant="secondary"
                        className="px-2.5 py-1 type-button-sm"
                        disabled={busyId === proposal.id}
                        onClick={() => setDescartando(null)}
                      >
                        Cancelar
                      </Button>
                      <Button
                        variant="primary"
                        className="px-2.5 py-1 type-button-sm"
                        disabled={busyId === proposal.id || escrita.desabilitado}
                        title={escrita.dica}
                        onClick={() => void descartar(proposal)}
                      >
                        {busyId === proposal.id ? "Descartando…" : "Confirmar descarte"}
                      </Button>
                    </>
                  ) : null}
                  {proposal.status === "rascunho" && descartando !== proposal.id ? (
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1 type-button-sm"
                      disabled={busyId === proposal.id || escrita.desabilitado}
                      title={escrita.dica}
                      onClick={() => setDescartando(proposal.id)}
                    >
                      Descartar esta versão
                    </Button>
                  ) : null}
                  {proposal.status === "rascunho" ? (
                    descartando !== proposal.id ? (
                      <Button
                        variant="secondary"
                        className="px-2.5 py-1 type-button-sm"
                        disabled={busyId === proposal.id || escrita.desabilitado}
                        title={escrita.dica}
                        onClick={() => void submitForSending(proposal)}
                      >
                        {busyId === proposal.id ? "Enviando…" : "Marcar como enviada"}
                      </Button>
                    ) : null
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        className="px-2.5 py-1 type-button-sm"
                        disabled={busyId === proposal.id || escrita.desabilitado}
                        title={escrita.dica}
                        onClick={() => void advanceStatus(proposal, "recusada")}
                      >
                        Marcar como recusada
                      </Button>
                      <Button
                        variant="primary"
                        className="px-2.5 py-1 type-button-sm"
                        disabled={busyId === proposal.id || escrita.desabilitado}
                        title={escrita.dica}
                        onClick={() => void advanceStatus(proposal, "aceita")}
                      >
                        Marcar como aceita
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
