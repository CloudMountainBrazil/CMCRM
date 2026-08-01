import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, DataTable, SkeletonStack } from "design-system";
import type { Lead, LeadStatus } from "mock-data";
import { companyRoute, leadRoute, opportunityRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const STATUS_VARIANT: Record<LeadStatus, BadgeVariant> = {
  novo: "warning",
  "em-qualificacao": "warning",
  qualificado: "success",
  convertido: "success",
  descartado: "inactive",
};
const STATUS_LABEL: Record<LeadStatus, string> = {
  novo: "Novo",
  "em-qualificacao": "Em qualificação",
  qualificado: "Qualificado",
  convertido: "Convertido",
  descartado: "Descartado",
};

function formatCreatedAt(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/**
 * Leads (Fase 13, doc 05 §5/§6.7, doc 08 item 68). Os 2 leads reais via
 * WhatsApp (dataset desde a Fase 3): o desconhecido, ainda não convertido,
 * ganha a rota de detalhe nomeada exigida pelo doc 05 §5
 * (`/app/leads/lead-whatsapp`); o já qualificado tem `convertedCompanyId`/
 * `convertedOpportunityId` reais desde a Fase 3 — em vez de mandá-lo para
 * uma tela de detalhe própria que não existe, o clique navega direto para
 * a oportunidade já convertida (dado real, mais útil que um aviso).
 */
export function LeadsPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();

  function openLead(lead: Lead) {
    if (lead.convertedOpportunityId) {
      navigate({ to: opportunityRoute(lead.convertedOpportunityId) });
      return;
    }
    navigate({ to: leadRoute(lead.id) });
  }

  const columns: ColumnDef<Lead>[] = [
    {
      id: "contato",
      header: "Contato / canal",
      accessorFn: (lead) => lead.contactName ?? lead.channelHandle,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.contactName ?? "Contato não identificado"}</span>
          <span className="text-[11px] text-text-muted">{row.original.channelHandle}</span>
        </div>
      ),
    },
    { id: "origem", header: "Origem", accessorFn: (lead) => lead.origin },
    {
      id: "mensagem",
      header: "Mensagem",
      accessorFn: (lead) => lead.message,
      cell: ({ getValue }) => <span className="line-clamp-1 text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (lead) => lead.status,
      cell: ({ row }) => <Badge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
    {
      id: "criado",
      header: "Criado em",
      accessorFn: (lead) => lead.createdAt,
      cell: ({ row }) => <span className="text-text-muted">{formatCreatedAt(row.original.createdAt)}</span>,
    },
    {
      id: "convertido",
      header: "Convertido em",
      accessorFn: (lead) => lead.convertedCompanyId ?? "",
      cell: ({ row }) => {
        const companyId = row.original.convertedCompanyId;
        if (!companyId) return <span className="text-text-muted">—</span>;
        const companyName = data.companies.find((company) => company.id === companyId)?.name ?? companyId;
        return (
          <button type="button" className="text-accent hover:underline" onClick={() => navigate({ to: companyRoute(companyId) })}>
            {companyName}
          </button>
        );
      },
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Leads</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${data.leads.length} ${data.leads.length === 1 ? "lead" : "leads"}`}
        </p>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <DataTable columns={columns} data={data.leads} getRowId={(lead) => lead.id} onRowClick={openLead} caption="Leads" />
      )}
    </div>
  );
}
