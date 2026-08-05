import { useEffect, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "design-system";
import { getLead, type ConvertLeadResult, type LeadDto, type LeadStatus } from "../../api/leads.js";
import { ConvertLeadDialog } from "./ConvertLeadDialog.js";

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
 * Lead — detalhe real (Fase 3, doc 10 §3, módulo `leads`) — evolução da tela do protótipo,
 * que era fixa a um único lead do dataset mock. Aqui: dado real via `GET /leads/:id`, e um
 * botão "Converter em oportunidade" real (`ConvertLeadDialog`) para leads ainda não
 * convertidos. O fluxo completo do Roteiro C (associação a partir da fila de Comunicações,
 * correspondências ambíguas resolvidas ali) continua fora de escopo — só existe na Fase 5
 * (módulo `communications`) — esta tela mostra as correspondências ambíguas reais que já
 * vierem do backend (`ambiguousMatches`), mas não tenta resolvê-las aqui.
 */
export function LeadDetailPage() {
  const params = useParams({ strict: false }) as { leadId?: string };
  const navigate = useNavigate();
  const leadId = params.leadId;

  const [lead, setLead] = useState<LeadDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!leadId) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    getLead(leadId)
      .then((data) => {
        if (!cancelled) {
          setLead(data);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  function handleConverted(result: ConvertLeadResult) {
    setLead(result);
    if (result.convertedOpportunityId) {
      void navigate({ to: "/app/opportunities/$opportunityId", params: { opportunityId: result.convertedOpportunityId } });
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !lead) {
    return (
      <div className="flex flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Lead não encontrado"
          description="Este lead não existe ou você não tem acesso a ele."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/leads" })}>
              Voltar para Leads
            </Button>
          }
        />
      </div>
    );
  }

  const isConverted = lead.status === "convertido" || Boolean(lead.convertedOpportunityId);

  return (
    <div className="flex flex-col gap-4 px-6 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-xs text-text-muted">
            <button type="button" className="hover:underline" onClick={() => navigate({ to: "/app/leads" })}>
              Leads
            </button>{" "}
            / {lead.contactName ?? "Contato não identificado"}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-text">{lead.contactName ?? "Contato não identificado"}</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {lead.channelHandle} · Origem: {lead.origin}
            {lead.ownerName ? ` · Responsável: ${lead.ownerName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={STATUS_VARIANT[lead.status]}>{STATUS_LABEL[lead.status]}</Badge>
          {!isConverted ? <ConvertLeadDialog lead={lead} onConverted={handleConverted} /> : null}
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Mensagem original</h4>
        <p className="font-sans text-xs text-text">{lead.message ?? "Sem mensagem registrada."}</p>
        <p className="font-sans text-[11px] text-text-muted">
          Recebido em {new Date(lead.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}
        </p>
      </div>

      {isConverted ? (
        <div className="flex flex-col gap-2 rounded-ds border border-success bg-success-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-success">Convertido</h4>
          <p className="font-sans text-xs text-text">
            Este lead já foi convertido em oportunidade.{" "}
            {lead.convertedOpportunityId ? (
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => navigate({ to: "/app/opportunities/$opportunityId", params: { opportunityId: lead.convertedOpportunityId as string } })}
              >
                Abrir oportunidade
              </button>
            ) : null}
            {lead.convertedCompanyId ? (
              <>
                {" "}
                ·{" "}
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() => navigate({ to: "/app/companies/$companyId", params: { companyId: lead.convertedCompanyId as string } })}
                >
                  Abrir empresa
                </button>
              </>
            ) : null}
          </p>
        </div>
      ) : lead.ambiguousMatches && lead.ambiguousMatches.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-ds border border-warning bg-warning-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-warning">Possíveis empresas correspondentes</h4>
          <p className="font-sans text-xs text-text">
            {lead.ambiguousMatches.length} correspondência(s) ambígua(s) encontrada(s). A resolução automática desta lista faz parte da fila
            de Comunicações (Fase 5) — por enquanto, converta manualmente escolhendo a empresa certa abaixo.
          </p>
        </div>
      ) : (
        <EmptyState
          title="Nenhuma empresa associada ainda"
          description="Este lead ainda não tem uma empresa correspondente identificada. Converta manualmente escolhendo a empresa no botão acima."
        />
      )}
    </div>
  );
}
