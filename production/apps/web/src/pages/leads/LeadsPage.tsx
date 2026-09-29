import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  type BadgeVariant,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  PAGE_FRAME,
  SkeletonStack,
} from "design-system";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { listLeads, type LeadDto, type LeadStatus } from "../../api/leads.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { formatCount } from "../../shared/number.js";
import { CreateLeadDialog } from "./CreateLeadDialog.js";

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

/**
 * Leads (Fase 3, doc 10 §3, módulo `leads`) — evolução real da lista do protótipo
 * (`LeadsPage.tsx`, que só tinha 1 lead fixo do dataset mock e delegava qualificação/
 * conversão inteiramente para a fila de Comunicações, módulo só real na Fase 5). Aqui:
 * dado real via `GET /leads`, e um fluxo de conversão próprio e simples
 * (`ConvertLeadDialog`, na tela de detalhe) — suficiente para o escopo desta fase, sem
 * duplicar o Roteiro C completo de Comunicações.
 *
 * `GET /leads` não documenta um parâmetro `?q=` no contrato desta fase (diferente de
 * `/companies`/`/opportunities`) — a busca abaixo filtra em memória sobre a lista já
 * carregada, decisão local forçada pelo contrato real disponível, não um atalho evitável.
 */
export function LeadsPage() {
  const navigate = useNavigate();
  const [leads, setLeads] = useState<LeadDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    listLeads().then(
      (data) => {
        setLeads(data);
        setLoading(false);
      },
      (erro: unknown) => {
        setErroDeCarregamento(mensagemDeCarregamento(erro, "os leads"));
        setLoading(false);
      },
    );
  }, []);

  function handleCreated(lead: LeadDto) {
    setLeads((current) => [lead, ...current]);
  }

  function openLead(lead: LeadDto) {
    if (lead.convertedOpportunityId) {
      void navigate({
        to: "/app/opportunities/$opportunityId",
        params: { opportunityId: lead.convertedOpportunityId },
      });
      return;
    }
    void navigate({ to: "/app/leads/$leadId", params: { leadId: lead.id } });
  }

  const query = searchQuery.trim().toLowerCase();
  const filteredLeads = query
    ? leads.filter(
        (lead) =>
          (lead.contactName ?? "").toLowerCase().includes(query) ||
          lead.channelHandle.toLowerCase().includes(query) ||
          (lead.message ?? "").toLowerCase().includes(query),
      )
    : leads;

  const columns: ColumnDef<LeadDto>[] = [
    {
      id: "contato",
      header: "Contato / canal",
      accessorFn: (lead) => lead.contactName ?? lead.channelHandle,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">
            {row.original.contactName ?? "Contato não identificado"}
          </span>
          <span className="text-[11px] text-text-muted">{row.original.channelHandle}</span>
        </div>
      ),
    },
    { id: "origem", header: "Origem", accessorFn: (lead) => lead.origin },
    {
      id: "mensagem",
      header: "Mensagem",
      accessorFn: (lead) => lead.message ?? "",
      cell: ({ getValue }) => (
        <span className="line-clamp-1 text-text-muted">{getValue<string>() || "—"}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (lead) => lead.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      id: "responsavel",
      header: "Responsável",
      accessorFn: (lead) => lead.ownerName ?? "—",
    },
    {
      id: "convertido",
      header: "Convertido em",
      accessorFn: (lead) => lead.convertedCompanyName ?? "",
      cell: ({ row }) =>
        row.original.convertedCompanyName ? (
          <span className="font-medium text-accent">{row.original.convertedCompanyName}</span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      id: "criado",
      header: "Criado em",
      accessorFn: (lead) => lead.createdAt,
      cell: ({ row }) => (
        <span className="text-text-muted">{formatEventDateTime(row.original.createdAt)}</span>
      ),
    },
  ];

  const contagem = leads.length;
  const rotuloDeContagem = contagem === 1 ? "lead" : "leads";

  usePageChrome({
    subtitle: loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`,
    actions: <CreateLeadDialog onCreated={handleCreated} />,
  });

  return (
    <div className={PAGE_FRAME}>
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar por contato, canal ou mensagem…"
        searchLabel="Buscar leads"
      />

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : leads.length === 0 ? (
        <EmptyState
          title="Nenhum lead cadastrado ainda"
          description="Leads aparecem aqui assim que forem criados ou recebidos por um canal integrado."
          action={
            <CreateLeadDialog onCreated={handleCreated} triggerLabel="Cadastrar primeiro lead" />
          }
        />
      ) : filteredLeads.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
          action={
            <Button variant="secondary" onClick={() => setSearchQuery("")}>
              Limpar busca
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredLeads}
          getRowId={(lead) => lead.id}
          onRowClick={openLead}
          pageSize={20}
          caption="Leads"
        />
      )}
    </div>
  );
}
