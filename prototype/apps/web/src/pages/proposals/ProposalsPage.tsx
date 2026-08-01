import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, DataTable, Dialog, EmptyState, SkeletonStack } from "design-system";
import type { Proposal, ProposalStatus } from "mock-data";
import { formatCurrencyBRL, opportunityRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const STATUS_VARIANT: Record<ProposalStatus, BadgeVariant> = {
  rascunho: "inactive",
  "em-aprovacao": "warning",
  aprovada: "success",
  enviada: "warning",
  revisada: "warning",
  aceita: "success",
  rejeitada: "danger",
  expirada: "inactive",
};
const STATUS_LABEL: Record<ProposalStatus, string> = {
  rascunho: "Rascunho",
  "em-aprovacao": "Em aprovação",
  aprovada: "Aprovada",
  enviada: "Enviada",
  revisada: "Revisada",
  aceita: "Aceita",
  rejeitada: "Rejeitada",
  expirada: "Expirada",
};

function formatDate(iso: string | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Propostas (Fase 13, doc 05 §5, doc 01 §7.14, doc 08 item 68). Mesma
 * disciplina do item 46 (Fase 9, "abrir proposta" via diálogo local): só a
 * Expansão Data Center tem proposta real registrada (`fixtures/
 * proposals.ts`, item 68) — a lista mostra essa única linha real; as
 * outras 11 oportunidades continuam sem proposta, refletido honestamente
 * (nada aqui simula propostas que não existem). Abrir a linha mostra o
 * detalhe completo (itens, condições, histórico de versões) num diálogo,
 * mesmo padrão visual já usado para "abrir proposta" na Oportunidade 360.
 */
export function ProposalsPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const [openProposalId, setOpenProposalId] = useState<string | null>(null);

  const openProposal = data.proposals.find((proposal) => proposal.id === openProposalId) ?? null;
  const openOpportunity = openProposal ? data.opportunities.find((opportunity) => opportunity.id === openProposal.opportunityId) : undefined;

  const columns: ColumnDef<Proposal>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (proposal) => data.opportunities.find((opportunity) => opportunity.id === proposal.opportunityId)?.name ?? proposal.opportunityId,
      cell: ({ getValue }) => <span className="font-semibold text-text">{getValue<string>()}</span>,
    },
    { id: "versao", header: "Versão", accessorFn: (proposal) => `v${proposal.version}` },
    {
      id: "status",
      header: "Status",
      accessorFn: (proposal) => proposal.status,
      cell: ({ row }) => <Badge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (proposal) => proposal.value,
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
    { id: "enviada", header: "Enviada em", accessorFn: (proposal) => proposal.sentAt ?? "", cell: ({ row }) => <span className="text-text-muted">{formatDate(row.original.sentAt)}</span> },
    { id: "validade", header: "Válida até", accessorFn: (proposal) => proposal.validUntil ?? "", cell: ({ row }) => <span className="text-text-muted">{formatDate(row.original.validUntil)}</span> },
  ];

  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Propostas</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${data.proposals.length} ${data.proposals.length === 1 ? "proposta registrada" : "propostas registradas"}`}
        </p>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : data.proposals.length === 0 ? (
        <EmptyState title="Nenhuma proposta registrada" description="Nenhuma oportunidade tem proposta enviada no cenário de dados atual." />
      ) : (
        <DataTable
          columns={columns}
          data={data.proposals}
          getRowId={(proposal) => proposal.id}
          onRowClick={(proposal) => setOpenProposalId(proposal.id)}
          caption="Propostas"
        />
      )}

      <Dialog
        trigger={<span />}
        open={openProposal !== null}
        onOpenChange={(open) => !open && setOpenProposalId(null)}
        title={openProposal ? `Proposta v${openProposal.version} — ${openOpportunity?.name ?? openProposal.opportunityId}` : ""}
        description={openProposal?.conditions}
      >
        {openProposal ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col divide-y divide-border rounded-ds border border-border">
              {openProposal.items.map((item, index) => (
                <div key={`${item.description}-${index}`} className="flex items-center justify-between px-3 py-2 font-sans text-xs">
                  <span className="text-text">
                    {item.quantity}× {item.description}
                  </span>
                  <span className="font-semibold text-text">{formatCurrencyBRL(item.value)}</span>
                </div>
              ))}
            </div>
            {openProposal.documentName ? (
              <p className="font-sans text-[11px] text-text-muted">Documento: {openProposal.documentName}</p>
            ) : null}
            <div className="flex flex-col gap-1">
              <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Histórico</h4>
              {openProposal.history.map((entry) => (
                <p key={entry.at} className="font-sans text-xs text-text-muted">
                  {formatDate(entry.at)} — {entry.label}
                </p>
              ))}
            </div>
            {openOpportunity ? (
              <button
                type="button"
                className="self-start font-sans text-xs text-accent hover:underline"
                onClick={() => {
                  setOpenProposalId(null);
                  navigate({ to: opportunityRoute(openOpportunity.id) });
                }}
              >
                Abrir oportunidade →
              </button>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
