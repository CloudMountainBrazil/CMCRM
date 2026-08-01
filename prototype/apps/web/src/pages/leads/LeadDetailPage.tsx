import { useNavigate } from "@tanstack/react-router";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "design-system";
import type { LeadStatus } from "mock-data";
import { communicationRoute } from "../today/format";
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

/**
 * Lead — WhatsApp (Fase 13, doc 05 §5/§6.7, doc 08 item 68) — única rota de
 * detalhe de lead exigida, pinada ao lead desconhecido real (ainda sem
 * empresa associada no cenário base). A qualificação/conversão em si já é
 * o Roteiro C (doc 05 §10), inteiramente resolvido dentro de Comunicações
 * desde a Fase 7 — replicar esse mecanismo aqui duplicaria a mesma
 * interação em dois lugares; esta tela só documenta o registro e aponta
 * para onde a ação real acontece, honesto sobre o que ainda não tem match.
 */
export function LeadDetailPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();

  const lead = data.leads.find((candidate) => candidate.id === "lead-whatsapp-desconhecido") ?? null;

  if (data.loading) {
    return (
      <div className="mx-auto flex max-w-[800px] flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="mx-auto flex max-w-[800px] flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Lead não encontrado"
          description="Este lead não existe no cenário de dados atual."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/leads" })}>
              Voltar para Leads
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[800px] flex-col gap-4 px-6 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-xs text-text-muted">
            <button type="button" className="hover:underline" onClick={() => navigate({ to: "/app/leads" })}>
              Leads
            </button>{" "}
            / Lead — WhatsApp
          </p>
          <h1 className="mt-1 text-xl font-semibold text-text">{lead.contactName ?? "Contato não identificado"}</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {lead.channelHandle} · Origem: {lead.origin}
          </p>
        </div>
        <Badge variant={STATUS_VARIANT[lead.status]}>{STATUS_LABEL[lead.status]}</Badge>
      </div>

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Mensagem original</h4>
        <p className="font-sans text-xs text-text">{lead.message}</p>
        <p className="font-sans text-[11px] text-text-muted">
          Recebida em {new Date(lead.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}
        </p>
      </div>

      {lead.ambiguousMatches && lead.ambiguousMatches.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-ds border border-warning bg-warning-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-warning">Possíveis empresas correspondentes</h4>
          <p className="font-sans text-xs text-text">
            {lead.ambiguousMatches.length} correspondência(s) ambígua(s) — resolva a associação na fila de Comunicações.
          </p>
        </div>
      ) : (
        <EmptyState
          title="Nenhuma empresa associada ainda"
          description="Este lead ainda não tem uma empresa correspondente identificada. Qualificar e converter este lead acontece na fila de Comunicações (Roteiro C), preservando o histórico da conversa."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: communicationRoute("comm-whatsapp-desconhecido") })}>
              Abrir na fila de Comunicações
            </Button>
          }
        />
      )}
    </div>
  );
}
