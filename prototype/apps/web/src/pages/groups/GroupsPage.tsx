import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, DataTable, SkeletonStack } from "design-system";
import type { EconomicGroup, PotentialLevel } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { formatCurrencyBRL, groupRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const POTENTIAL_VARIANT: Record<PotentialLevel, BadgeVariant> = { alto: "success", medio: "warning", baixo: "inactive" };
const POTENTIAL_LABEL: Record<PotentialLevel, string> = { alto: "Alto", medio: "Médio", baixo: "Baixo" };

interface GroupRow {
  group: EconomicGroup;
  ownerName: string;
  companyCount: number;
  pipelineValue: number;
}

/**
 * Grupos econômicos (Fase 13, doc 05 §5/§6.2, doc 08 item 68). O dataset
 * real tem só 1 grupo (Atlas Holding, `eg-atlas-holding`) — a lista fica
 * honesta com 1 linha real em vez de inventar outros grupos, mesmo padrão
 * já usado por Pessoas (4) e Leads (2) desde a Fase 3.
 */
export function GroupsPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const rows: GroupRow[] = data.economicGroups.map((group) => {
    const companies = data.companies.filter((company) => group.companyIds.includes(company.id));
    const pipelineValue = data.opportunities
      .filter((opportunity) => opportunity.status === "aberta" && companies.some((company) => company.id === opportunity.companyId))
      .reduce((total, opportunity) => total + opportunity.value, 0);
    return {
      group,
      ownerName: data.users.find((user) => user.id === group.ownerUserId)?.name ?? "—",
      companyCount: companies.length,
      pipelineValue,
    };
  });

  function openGroup(group: EconomicGroup) {
    const route = groupRoute(group.id);
    if (route === "/app/groups") {
      showToast(`"${group.name}" ainda não tem uma tela de detalhe dedicada.`);
      return;
    }
    navigate({ to: route });
  }

  const columns: ColumnDef<GroupRow>[] = [
    { id: "grupo", header: "Grupo", accessorFn: (row) => row.group.name, cell: ({ row }) => <span className="font-semibold text-text">{row.original.group.name}</span> },
    { id: "setor", header: "Setor", accessorFn: (row) => row.group.sector },
    {
      id: "potencial",
      header: "Potencial",
      accessorFn: (row) => row.group.potential,
      cell: ({ row }) => <Badge variant={POTENTIAL_VARIANT[row.original.group.potential]}>{POTENTIAL_LABEL[row.original.group.potential]}</Badge>,
    },
    { id: "classificacao", header: "Classificação", accessorFn: (row) => row.group.classification },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName },
    { id: "empresas", header: "Empresas", accessorFn: (row) => row.companyCount, meta: { align: "right" } },
    {
      id: "pipeline",
      header: "Pipeline aberto",
      accessorFn: (row) => row.pipelineValue,
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Grupos econômicos</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${rows.length} ${rows.length === 1 ? "grupo" : "grupos"}`}
        </p>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <DataTable columns={columns} data={rows} getRowId={(row) => row.group.id} onRowClick={(row) => openGroup(row.group)} caption="Grupos econômicos" />
      )}
    </div>
  );
}
