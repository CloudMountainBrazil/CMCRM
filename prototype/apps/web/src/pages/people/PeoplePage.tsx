import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, DataTable, SkeletonStack } from "design-system";
import type { Person } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { STAKEHOLDER_ROLE_LABEL } from "../opportunities/format";
import { formatDaysAgo, personRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const INFLUENCE_VARIANT: Record<Person["influence"], BadgeVariant> = { alta: "success", media: "warning", baixa: "inactive" };
const INFLUENCE_LABEL: Record<Person["influence"], string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

function daysSince(iso: string | undefined, reference: Date): number | undefined {
  if (!iso) return undefined;
  return Math.floor((reference.getTime() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24));
}

const REFERENCE_NOW = new Date("2026-07-28T18:00:00.000Z");

interface PersonRow {
  person: Person;
  companyName: string;
}

/**
 * Pessoas (Fase 13, doc 05 §5/§6.4, doc 08 item 68). As 4 pessoas reais da
 * Atlas Engenharia (dataset desde a Fase 3) ganham aqui uma lista
 * standalone — só Carlos Mendes tem rota de detalhe própria (item 68,
 * mesmo padrão nomeado de Grupos/Reuniões); as outras 3 mostram um aviso
 * honesto em vez de navegar para uma tela vazia.
 */
export function PeoplePage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const rows: PersonRow[] = data.people.map((person) => ({
    person,
    companyName: data.companies.find((company) => company.id === person.companyLinks.find((link) => link.isCurrent)?.companyId)?.name ?? "—",
  }));

  function openPerson(person: Person) {
    const route = personRoute(person.id);
    if (route === "/app/people") {
      showToast(`"${person.name}" ainda não tem uma tela de detalhe dedicada.`);
      return;
    }
    navigate({ to: route });
  }

  const columns: ColumnDef<PersonRow>[] = [
    { id: "nome", header: "Nome", accessorFn: (row) => row.person.name, cell: ({ row }) => <span className="font-semibold text-text">{row.original.person.name}</span> },
    { id: "cargo", header: "Cargo", accessorFn: (row) => row.person.title },
    { id: "empresa", header: "Empresa", accessorFn: (row) => row.companyName, cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span> },
    {
      id: "papel",
      header: "Papel de decisão",
      accessorFn: (row) => STAKEHOLDER_ROLE_LABEL[row.person.decisionRole],
    },
    {
      id: "influencia",
      header: "Influência",
      accessorFn: (row) => row.person.influence,
      cell: ({ row }) => <Badge variant={INFLUENCE_VARIANT[row.original.person.influence]}>{INFLUENCE_LABEL[row.original.person.influence]}</Badge>,
    },
    {
      id: "ultima",
      header: "Última interação",
      accessorFn: (row) => row.person.lastInteractionAt ?? "",
      cell: ({ row }) => {
        const days = daysSince(row.original.person.lastInteractionAt, REFERENCE_NOW);
        return <span className="text-text-muted">{days !== undefined ? formatDaysAgo(days) : "—"}</span>;
      },
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Pessoas</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${rows.length} ${rows.length === 1 ? "registro" : "registros"}`}
        </p>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <DataTable columns={columns} data={rows} getRowId={(row) => row.person.id} onRowClick={(row) => openPerson(row.person)} caption="Pessoas" />
      )}
    </div>
  );
}
