import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, EmptyState, FilterBar, SkeletonStack } from "design-system";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { formatLastInteraction } from "../companies/format.js";
import { CreatePersonDialog } from "./CreatePersonDialog.js";
import { decisionRoleLabel, influenceBadge, stanceBadge } from "./format.js";

/**
 * Fase 4 do doc 14 (§4.2): os mapas de influência que viviam aqui foram para `format.js` e
 * passaram a aceitar as DUAS grafias que existiam em produção (`alta/media/baixa` desta tela e
 * `alto/medio/baixo` do `AccountIntelligencePanel`), normalizando na leitura. Duplicar o mapa em
 * cada tela foi o que permitiu as duas divergirem sem ninguém notar.
 */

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
  const [searchQuery, setSearchQuery] = useState("");
  const [generation, setGeneration] = useState(0);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`: busca real debounced em 250ms.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listPeople(searchQuery).then((data) => {
        if (!cancelled) {
          setPeople(data);
          setLoading(false);
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation]);

  const columns: ColumnDef<PersonListItemDto>[] = [
    {
      id: "nome",
      header: "Nome",
      accessorFn: (row) => row.name,
      cell: ({ row }) => <span className="font-semibold text-text">{row.original.name}</span>,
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
  ];

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Pessoas</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading
              ? "Carregando…"
              : `${people.length} ${people.length === 1 ? "registro" : "registros"}`}
          </p>
        </div>
        <CreatePersonDialog onCreated={() => setGeneration((g) => g + 1)} />
      </div>

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar pessoa…"
        searchLabel="Buscar pessoas"
      />

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : people.length === 0 && !searchQuery.trim() ? (
        <EmptyState
          title="Nenhuma pessoa cadastrada ainda"
          description="Crie a primeira pessoa ou vincule contatos a partir da Empresa 360."
        />
      ) : people.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
        />
      ) : (
        <DataTable
          columns={columns}
          data={people}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/people/${row.id}` })}
          caption="Pessoas"
        />
      )}
    </div>
  );
}
