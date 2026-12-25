import { celula } from "../../shared/celula.js";
import { type ButtonHTMLAttributes, type ReactNode, useMemo, useState } from "react";
import { Select as RadixSelect } from "radix-ui";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { InlineError } from "../../shared/InlineError.js";
import { podeAtribuirSemDono, useUsuarioDaSessao } from "../../shell/useSession.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  assignUnassignedOpportunity,
  listUnassignedOpportunities,
  type OpportunityListItemDto,
} from "../../api/opportunities.js";
import { listVerticals } from "../../api/verticals.js";
import { resumoDaVertical } from "../../shared/vertical.js";
import {
  SEM_FILTRO_DE_VERTICAL,
  VerticalFilter,
  type FiltroDeVertical,
} from "../../shared/VerticalFilter.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { formatCloseDate, formatCurrencyBRL, opportunityValueNumber } from "./format.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D13, ADR 0014 §2.10) — a FILA DE
 * OPORTUNIDADES SEM DONO.
 *
 * ## Por que esta tela é metade de uma decisão, e não um relatório
 *
 * A D13 diz que a oportunidade criada pelo caminho secundário nasce com o dono da EMPRESA e, não
 * havendo dono da empresa, **sem dono** — porque nascer com um dono arbitrário distorceria o
 * relatório de quem vende. Sem um lugar onde ela apareça, "sem dono" não seria um estado: seria
 * uma oportunidade perdida dentro do banco, que ninguém trabalha porque ninguém a vê. Esta tela é
 * o que torna a outra metade verdadeira.
 *
 * ## Ela não é só do caminho secundário
 *
 * Toda oportunidade aberta sem responsável entra aqui, tenha vindo do Pre-Sales, de uma
 * importação ou de um cadastro que ninguém terminou. Restringir a fila à origem `presales` faria
 * a tela mentir por omissão sobre o próprio funil — e o problema que ela resolve é o mesmo.
 */
const SEM_USUARIOS: UserDto[] = [];
const SEM_OPORTUNIDADES: OpportunityListItemDto[] = [];

type ButtonVariant = "primary" | "secondary" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

type BadgeVariant = "success";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
};

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      {children}
    </span>
  );
}

/** Estado vazio local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento local — mesma anatomia do `SkeletonStack` do pacote
 * compartilhado, sem o import. */
function SkeletonStack({ widths = ["70%", "45%", "85%"] }: { widths?: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

interface SelectOption {
  value: string;
  label: string;
}

/** Seletor local — mesma anatomia do `Select` do pacote compartilhado, radix-ui direto, sem o import. */
function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className = "",
  "aria-label": ariaLabel,
}: {
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        aria-label={ariaLabel}
        className={`flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent ${className}`}
      >
        {/*
          `placeholder` do componente, e NÃO uma opção de valor vazio na lista: a captura da
          prova mostrou o seletor em branco, sem rótulo nenhum — o Radix não desenha uma opção
          de valor "" como texto do gatilho, e quem olha a fila não vê que ali há uma lista de
          pessoas. Sem isto, a coluna que existe para adotar a oportunidade parece um campo
          morto.
        */}
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <ChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-sm"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function ChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Tabela local — porta reduzida de `DataTable.tsx`, só o subconjunto que esta fila usa
 * (ordenação por coluna e paginação, sem `selectable`/`onRowClick`: a fila nunca teve
 * seleção de linha nem abre nada ao clicar — a ação é o seletor + botão da própria linha).
 */
function DataTable<TData>({
  columns,
  data,
  getRowId,
  pageSize = 10,
  caption,
}: {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  pageSize?: number;
  caption?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    getRowId,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const rows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * coluna SEM rótulo não é ordenável — nenhuma coluna desta tabela está nesse
                   * caso hoje, mas a guarda é a mesma do `DataTable` removido, não um atalho que
                   * assume "aqui sempre tem nome".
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
            {rows.length === 0 ? (
              <tr className={cartoes.bloco}>
                <td
                  colSpan={columns.length}
                  className={`${cartoes.bloco} px-2.5 py-6 text-center text-text-muted`}
                >
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  className={`${cartoes.linha} border-b border-border last:border-b-0 hover:bg-mist`}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        data-rotulo={rotuloDoCartao(cell.column, "oportunidade")}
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
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Próxima
            </Button>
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

function FilaSemDono() {
  const catalogo = useAsyncData(listVerticals, []);
  const [vertical, setVertical] = useState<FiltroDeVertical>(SEM_FILTRO_DE_VERTICAL);
  const fila = useAsyncData<OpportunityListItemDto[]>(
    () => listUnassignedOpportunities(vertical),
    [vertical],
  );
  const usuarios = useAsyncData<UserDto[]>(() => listUsers({ eligibleOwner: true }), []);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [atribuindo, setAtribuindo] = useState<string | null>(null);
  const [erroDaAcao, setErroDaAcao] = useState<string | null>(null);

  const oportunidades = fila.data ?? SEM_OPORTUNIDADES;
  const opcoes = useMemo(
    () => (usuarios.data ?? SEM_USUARIOS).map((u) => ({ value: u.id, label: u.name || u.email })),
    [usuarios.data],
  );

  async function atribuir(oportunidade: OpportunityListItemDto) {
    const dono = escolha[oportunidade.id];
    if (!dono) return;
    setAtribuindo(oportunidade.id);
    setErroDaAcao(null);
    try {
      await assignUnassignedOpportunity(oportunidade.id, dono);
      fila.refetch();
    } catch (err) {
      /*
       * O 409 de "já tem dono" é o caso normal de duas pessoas na mesma fila, e não uma falha do
       * produto: a mensagem tem de dizer isso, e a lista tem de ser relida — insistir sobre uma
       * linha que já saiu da fila é o que faria a pessoa achar que o botão não funciona.
       */
      setErroDaAcao(
        err instanceof Error ? err.message : "não foi possível atribuir esta oportunidade",
      );
      fila.refetch();
    } finally {
      setAtribuindo(null);
    }
  }

  const columns: ColumnDef<OpportunityListItemDto>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (o) => o.name,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.name}</span>
          <span className="type-aux text-text-muted">{row.original.companyName}</span>
          {row.original.ownerUserId && row.original.ownerStatus !== "ativo" ? (
            <span className="type-aux text-text-muted">
              Responsável inativo: {row.original.ownerName ?? "—"}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: "origem",
      header: "Origem",
      accessorFn: (o) => o.origin ?? "—",
      cell: ({ row }) =>
        row.original.origin === "presales" ? (
          /*
           * O emblema não é decoração: é o que diz ao gerente que esta linha veio de alguém
           * trabalhando um edital do outro lado, e não de um cadastro esquecido pela metade. As
           * duas espécies convivem nesta fila e pedem conversas diferentes.
           */
          <Badge variant="success">Pre-Sales</Badge>
        ) : (
          <span className="text-text-muted">{row.original.origin ?? "—"}</span>
        ),
    },
    {
      id: "vertical",
      header: "Vertical",
      accessorFn: (o) => resumoDaVertical(o) ?? "Sem vertical",
    },
    { id: "etapa", header: "Etapa", accessorFn: (o) => o.stageName },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (o) => opportunityValueNumber(o),
      meta: { align: "right" },
      cell: ({ row }) => (
        <span>
          {formatCurrencyBRL(opportunityValueNumber(row.original), row.original.currency)}
        </span>
      ),
    },
    {
      id: "fechamento",
      header: "Fechamento previsto",
      accessorFn: (o) => o.expectedCloseDate ?? "",
      cell: ({ row }) => <span>{formatCloseDate(row.original.expectedCloseDate)}</span>,
    },
    {
      id: "atribuir",
      header: "Atribuir a",
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Select
            aria-label={`Responsável para ${row.original.name}`}
            value={escolha[row.original.id] ?? undefined}
            onValueChange={(v) => setEscolha((atual) => ({ ...atual, [row.original.id]: v }))}
            options={opcoes}
            placeholder="Escolher responsável…"
            className="w-52"
          />
          <Button
            variant="secondary"
            className="px-2.5 py-1 type-button-sm"
            disabled={!escolha[row.original.id] || atribuindo === row.original.id}
            onClick={() => void atribuir(row.original)}
          >
            {atribuindo === row.original.id ? "Atribuindo…" : "Atribuir"}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div>
        <h2 className="text-xl font-semibold text-text">Oportunidades sem responsável</h2>
        <p className="mt-0.5 font-sans text-xs text-text-soft">
          {fila.loading
            ? "Carregando…"
            : `${oportunidades.length} ${
                oportunidades.length === 1 ? "oportunidade aberta" : "oportunidades abertas"
              } esperando responsável (sem responsável ou com o responsável inativo)`}
        </p>
      </div>

      {erroDaAcao ? <InlineError message={erroDaAcao} variant="banner" /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <VerticalFilter
          verticals={catalogo.data}
          falhou={catalogo.error !== null}
          value={vertical}
          onChange={setVertical}
        />
      </div>

      {fila.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : fila.error ? (
        <InlineError
          message={mensagemDeCarregamento(fila.error, "a fila de oportunidades sem responsável")}
          variant="banner"
        />
      ) : oportunidades.length === 0 && vertical.verticalId ? (
        <EmptyState
          title="Nenhum resultado para o filtro"
          description="Escolha outra vertical para ver as demais oportunidades da fila."
        />
      ) : oportunidades.length === 0 ? (
        <EmptyState
          title="Nenhuma oportunidade sem responsável"
          description="Toda oportunidade aberta desta organização tem responsável ativo. As criadas pelo Pre-Sales aparecem aqui quando a empresa ainda não tem responsável."
        />
      ) : (
        <DataTable
          columns={columns}
          data={oportunidades}
          getRowId={(o) => o.id}
          pageSize={20}
          caption="Oportunidades sem responsável"
        />
      )}
    </div>
  );
}

/**
 * CRM-F (G-02): a fila é por PERFIL no servidor (`perfilPodeAtribuir`) — o Diretor, por exemplo,
 * leva 403. Quem não pode nem monta a fila: sem a chamada, não há erro de console por 403.
 */
export function UnassignedOpportunitiesPage() {
  const { user, loading, erro } = useUsuarioDaSessao();
  if (loading) return <SkeletonStack />;
  if (erro) return <InlineError variant="banner" message={erro} />;
  if (!podeAtribuirSemDono(user)) {
    return (
      <EmptyState
        title="🔒 Sem acesso a esta fila"
        description="A fila de oportunidades sem responsável é do Administrador, do Executivo, do Gestor e do Diretor Comercial."
      />
    );
  }
  return <FilaSemDono />;
}
