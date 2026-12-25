import { celula } from "../../shared/celula.js";
import { useEffect, useState, type ReactNode } from "react";
import { ExportarCsvDaLista } from "../../shared/ExportarCsvButton.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { useResumoDeFaixa } from "../../shared/useResumoDeFaixa.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  CustomFieldFilterValueInput,
  useCustomFieldDefinitions,
} from "../../shared/CustomFieldsSection.js";
import {
  getPeopleSummary,
  listPeople,
  updatePerson,
  type PeopleSummaryDto,
  type PersonListItemDto,
} from "../../api/people.js";
import { deltaDeCompletude, deltaDeContagem, serieOuNada } from "../../api/trends.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { formatLastInteraction } from "../companies/format.js";
import { CreatePersonDialog } from "./CreatePersonDialog.js";
import { decisionRoleLabel, influenceBadge, stanceBadge, type BadgeVariant } from "./format.js";
import { formatCount, formatPercentFromPoints } from "../../shared/number.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

/**
 * Fase 0 do doc 19 — tela piloto dos padrões de composição.
 *
 * A faixa mede a **completude do cadastro**. Papel de decisão e postura são exatamente os dois
 * campos que a Fase 4 do doc 14 introduziu e que ninguém nunca mediu: existem como coluna na
 * tabela, mas não havia como saber de quantos contatos eles estão preenchidos sem contar à mão.
 *
 * doc 21 Fase 2: a contagem saiu do browser. Era `people.filter(...)` sobre a lista carregada,
 * e `GET /people` corta em 500 linhas — acima disso o denominador do cartão virava "de 500" em
 * silêncio. `GET /people/summary` conta no banco e traz, na mesma requisição, o período
 * anterior e a série, que a lista carregada não tinha como fornecer.
 *
 * O percentual sai de `formatPercentFromPoints` porque agora a entrada é PONTOS PERCENTUAIS
 * (0–100), e não mais fração — a função gêmea, `formatPercentFromRatio`, daria um número 100×
 * menor. As duas dizem a unidade no nome justamente por isso.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já aplicada a `EconomicGroupsPage.tsx` e a
 * `pages/pipeline/ui.tsx`, de onde `SectionCard`/`KpiRow`/`KpiCard`/`SkeletonStack` são
 * portados aqui com só o que esta faixa consome (sem `footer`, sem densidade `confortavel`).
 */

/**
 * Fase 4 do doc 14 (§4.2): os mapas de influência que viviam aqui foram para `format.js` e
 * passaram a aceitar as DUAS grafias que existiam em produção (`alta/media/baixa` desta tela e
 * `alto/medio/baixo` do `AccountIntelligencePanel`), normalizando na leitura. Duplicar o mapa em
 * cada tela foi o que permitiu as duas divergirem sem ninguém notar.
 */

/* doc 21 Fase 1 — denominador na `scale`, colado ao número; ver o mesmo comentário em
 * `CompaniesPage`, que é a outra metade desta faixa de completude. */
const escala = (part: number, total: number) => `${formatCount(part)} de ${formatCount(total)}`;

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

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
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

/** Serie curta do indicador — porta de `Sparkline.tsx`, só o traço (sem `StatTile`/`MeterTile`). */
function Sparkline({ points }: { points: number[] }) {
  if (points.length === 0) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Série constante não tem variação para desenhar — sem esta guarda o fallback nivelaria
  // todo ponto na mesma altura, uma linha reta que o olho lê como "cartão cheio" sem motivo.
  if (max === min) return null;
  const range = max - min;
  const stepX = 64 / (points.length - 1 || 1);
  const coords = points.map((value, index) => {
    const x = index * stepX;
    const y = 20 - ((value - min) / range) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const headCoords = coords.slice(-3).join(" ");
  const lastCoord = coords.at(-1)!;
  return (
    <svg
      className="mt-0.5 h-[22px] w-full"
      viewBox="0 0 64 22"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke="var(--neutral-300)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polyline
        points={headCoords}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={Number(lastCoord.split(",")[0])}
        cy={Number(lastCoord.split(",")[1])}
        r="2.5"
        fill="var(--accent)"
        stroke="var(--surface)"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Cartão de KPI — porta de `KpiCard.tsx`, com só o que esta faixa consome. */
function KpiCard({
  label,
  value,
  scale,
  delta,
  caption,
  sparklinePoints,
}: {
  label: string;
  value: string;
  scale?: string;
  delta?: { text: string; trend: "positivo" | "negativo" | "neutro" };
  caption?: string;
  sparklinePoints?: number[];
}) {
  const deltaTrendClasses: Record<"positivo" | "negativo" | "neutro", string> = {
    positivo: "text-success",
    negativo: "text-danger",
    neutro: "text-text-muted",
  };
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm">
      <span className="font-sans text-xs font-medium text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-sans text-lg font-semibold text-text tabular-nums">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-xs font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span className={`font-sans text-xs font-semibold ${deltaTrendClasses[delta.trend]}`}>
            {delta.text}
          </span>
        ) : null}
      </div>
      {caption ? <span className="font-sans type-aux text-text-muted">{caption}</span> : null}
      {sparklinePoints ? <Sparkline points={sparklinePoints} /> : null}
    </div>
  );
}

/** Faixa de cartões de KPI — porta de `KpiRow.tsx`. */
function KpiRow({ columns = 4, children }: { columns?: 2 | 3 | 4; children: ReactNode }) {
  const columnClasses: Record<2 | 3 | 4, string> = {
    2: "grid-cols-2",
    3: "grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
  };
  return <div className={`grid gap-2.5 ${columnClasses[columns]}`}>{children}</div>;
}

/**
 * A faixa da tela, como unidade própria (doc 21 Fase 2).
 *
 * Os quatro cartões compartilham denominador, série e nota, e nenhum deles faz sentido sozinho
 * — é literalmente a anatomia que `KpiRow` existe para impor. Extraída de `PeoplePage` porque
 * mantê-la inline empurrou a tela acima do teto de complexidade cognitiva; o remédio é separar
 * a unidade, não afrouxar a regra.
 *
 * Porta de `SectionCard.tsx` com densidade `compacta` fixa (`px-3 py-2.5`) — a única usada
 * aqui, por isso sem a prop de densidade que `pages/pipeline/ui.tsx` também não reexpõe.
 */
function FaixaDeCompletude({ summary }: { summary: PeopleSummaryDto | null }) {
  if (summary === null) return null;
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 px-3 pt-2.5">
        <div className="min-w-0">
          <h2 className="type-card-title text-text">Completude do cadastro</h2>
          <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">
            Quanto da base de contatos tem os campos que sustentam a estratégia de conta.
          </p>
        </div>
      </div>
      <div className="px-3 py-2.5 pt-2.5">
        <KpiRow columns={4}>
          <KpiCard
            label="Contatos"
            value={formatCount(summary.total.value)}
            caption="na organização"
            delta={deltaDeContagem(summary.total)}
            sparklinePoints={serieOuNada(summary.total.sparkline)}
          />
          <KpiCard
            label="Com papel de decisão"
            value={formatPercentFromPoints(summary.withRole.percent)}
            scale={escala(summary.withRole.value, summary.withRole.total)}
            delta={deltaDeCompletude(summary.withRole)}
            sparklinePoints={serieOuNada(summary.withRole.sparkline)}
          />
          <KpiCard
            label="Com postura mapeada"
            value={formatPercentFromPoints(summary.withStance.percent)}
            scale={escala(summary.withStance.value, summary.withStance.total)}
            delta={deltaDeCompletude(summary.withStance)}
            sparklinePoints={serieOuNada(summary.withStance.sparkline)}
          />
          <KpiCard
            label="Com e-mail"
            value={formatPercentFromPoints(summary.withEmail.percent)}
            scale={escala(summary.withEmail.value, summary.withEmail.total)}
            delta={deltaDeCompletude(summary.withEmail)}
            sparklinePoints={serieOuNada(summary.withEmail.sparkline)}
          />
        </KpiRow>
        {/*
          A nota diz POR QUE não há variação — série ainda enchendo, ou perfil com recorte. Sem
          ela, um cartão sem linha de variação e um cartão com variação zero pareceriam a mesma
          coisa, e a diferença entre "não mudou" e "ninguém mediu" é o assunto desta fase.
        */}
        {summary.note ? (
          <p className="mt-3 font-sans type-aux text-text-muted">{summary.note}</p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Pessoas (Fase 2, doc 10 §3, módulo `people`) — primeira vez que esta lista existe em
 * produção (não portada de nenhuma tela anterior do Gate F; o protótipo tinha uma versão
 * equivalente na Fase 13 do Gate D). Dado real via `GET /people`, busca real (`?q=`, FTS +
 * pg_trgm), nunca filtro em memória.
 */
export function PeoplePage() {
  const navigate = useNavigate();
  const [people, setPeople] = useState<PersonListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [generation, setGeneration] = useState(0);
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  /** U-CRMB-22-LISTA (dono 09/11/2026) — coluna/filtro de lista por campo personalizado. */
  const customFieldDefinitions = useCustomFieldDefinitions("person");
  const [customFieldFilterId, setCustomFieldFilterId] = useState("");
  const [customFieldFilterValue, setCustomFieldFilterValue] = useState("");
  const archiveAction = useArchiveAction(updatePerson);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: arquivar exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`: busca real debounced em 250ms.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listPeople(
        searchQuery,
        undefined,
        showArchived,
        customFieldFilterId || undefined,
        customFieldFilterValue || undefined,
      ).then(
        (data) => {
          if (cancelled) return;
          setPeople(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as pessoas"));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation, showArchived, customFieldFilterId, customFieldFilterValue]);

  /** U-CRMB-22-LISTA (dono 09/11/2026) — uma coluna por campo `showInList`, valor já formatado em label pelo backend (`loadCustomFieldListColumns`). */
  const customFieldListColumns: ColumnDef<PersonListItemDto>[] = (customFieldDefinitions ?? [])
    .filter((definition) => definition.showInList)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((definition) => ({
      id: `custom:${definition.id}`,
      header: definition.label,
      accessorFn: (row) => row.customFields[definition.id] ?? "—",
    }));

  const columns: ColumnDef<PersonListItemDto>[] = [
    {
      id: "nome",
      header: "Nome",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2">
          <button
            type="button"
            className="text-left font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={(event) => {
              event.stopPropagation();
              navigate({ to: `/app/people/${row.original.id}` });
            }}
          >
            {row.original.name}
          </button>
          <ArchivedBadge archivedAt={row.original.archivedAt} />
        </span>
      ),
    },
    { id: "cargo", header: "Cargo", accessorFn: (row) => row.title ?? "—" },
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.companyName ?? "—",
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "papel",
      header: "Papel de decisão",
      accessorFn: (row) => decisionRoleLabel(row.decisionRole),
    },
    { id: "email", header: "E-mail", accessorFn: (row) => row.emails[0] ?? "—" },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName ?? "—" },
    {
      id: "influencia",
      header: "Influência",
      accessorFn: (row) => row.influence ?? "",
      cell: ({ row }) => {
        const badge = influenceBadge(row.original.influence);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        );
      },
    },
    {
      /** Campo NOVO da Fase 4 (D11) — postura, distinta do papel na decisão. */
      id: "postura",
      header: "Postura",
      accessorFn: (row) => row.stance ?? "",
      cell: ({ row }) => {
        const badge = stanceBadge(row.original.stance);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        );
      },
    },
    {
      id: "ultima",
      header: "Última interação",
      accessorFn: (row) => row.lastInteractionAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">
          {formatLastInteraction(row.original.lastInteractionAt)}
        </span>
      ),
    },
    ...customFieldListColumns,
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "Arquivamento",
      enableSorting: false,
      accessorFn: (row) => (row.archivedAt ? "1" : "0"),
      cell: ({ row }) => {
        const person = row.original;
        if (person.archivedAt) {
          if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
          return (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(person.id, person.name, "unarchive");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
            >
              Desarquivar
            </button>
          );
        }
        if (!podeEscrever) return <span className="text-text-muted">—</span>;
        return (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              archiveAction.request(person.id, person.name, "archive");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
          >
            Arquivar
          </button>
        );
      },
    },
  ];

  /** Mesma ligação a `generation` de `CompaniesPage`: criar contato muda os contadores. */
  const summary = useResumoDeFaixa<PeopleSummaryDto>(getPeopleSummary, generation);

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : `${people.length} ${people.length === 1 ? "registro" : "registros"}`,
    actions: (
      <>
        <ExportarCsvDaLista
          base="people"
          filtros={{
            q: searchQuery,
            incluirArquivadas: showArchived,
            campoPersonalizadoId: customFieldFilterId,
            campoPersonalizadoValor: customFieldFilterValue,
          }}
        />
        <CreatePersonDialog onCreated={() => setGeneration((g) => g + 1)} />
      </>
    ),
  });

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <FaixaDeCompletude summary={summary} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            aria-label="Buscar pessoas"
            placeholder="Buscar pessoa…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 pl-7 font-sans text-xs text-text focus:border-accent"
          />
        </div>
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
        <ArchiveFilterToggle
          checked={showArchived}
          onChange={setShowArchived}
          id="mostrar-arquivados-pessoas"
        />
      </div>

      {loading ? (
        <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
          <div className="skeleton-line" style={{ width: "30%" }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
          <div className="skeleton-line" style={{ width: "50%" }} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : people.length === 0 && !searchQuery.trim() ? (
        /**
         * Fase 0 do doc 19: estado vazio **sempre com ação** — reaproveita o mesmo
         * `CreatePersonDialog` do cabeçalho, só com outro rótulo no gatilho.
         */
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhuma pessoa cadastrada ainda</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Crie a primeira pessoa ou vincule contatos a partir da Empresa 360.
          </p>
          <CreatePersonDialog
            onCreated={() => setGeneration((g) => g + 1)}
            triggerLabel="Cadastrar primeira pessoa"
          />
        </div>
      ) : people.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhum resultado para a busca</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Ajuste o termo buscado ou limpe a busca.
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
          >
            Limpar busca
          </button>
        </div>
      ) : (
        <PersonTable
          columns={columns}
          rows={people}
          onRowClick={(row) => navigate({ to: `/app/people/${row.id}` })}
        />
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => setGeneration((g) => g + 1))}
        onClose={archiveAction.close}
      />
    </div>
  );
}

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`), Fase 3 — mesma
 * técnica de `GroupTable` em `EconomicGroupsPage.tsx`: ordenação por coluna, paginação (mesmo
 * `pageSize` que a página já passava, 20) e sem `selectable` — esta tabela nunca usou seleção
 * de linha.
 */
function PersonTable({
  columns,
  rows,
  onRowClick,
}: {
  columns: ColumnDef<PersonListItemDto>[];
  rows: PersonListItemDto[];
  onRowClick: (row: PersonListItemDto) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    getRowId: (row) => row.id,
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
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          <caption className="sr-only">Pessoas</caption>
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
                  onClick={() => onRowClick(row.original)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onRowClick(row.original);
                    }
                  }}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        data-rotulo={rotuloDoCartao(cell.column, "nome")}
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
