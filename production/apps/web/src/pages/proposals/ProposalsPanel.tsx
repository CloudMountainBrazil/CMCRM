import { useEffect, useState } from "react";
import { Badge, type BadgeVariant, Button } from "design-system";
import { ApiError } from "../../api/client.js";
import { listProposalsByOpportunity, updateProposal, type ProposalListItemDto, type ProposalStatus } from "../../api/proposals.js";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { CreateProposalDialog } from "./CreateProposalDialog.js";

const STATUS_LABEL: Record<ProposalStatus, string> = { rascunho: "Rascunho", enviada: "Enviada", aceita: "Aceita", recusada: "Recusada" };
const STATUS_VARIANT: Record<ProposalStatus, BadgeVariant> = { rascunho: "inactive", enviada: "warning", aceita: "success", recusada: "danger" };

export function proposalTotalValueNumber(proposal: Pick<ProposalListItemDto, "totalValue">): number {
  const parsed = Number(proposal.totalValue);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatValidUntil(iso: string | null): string {
  if (!iso) return "sem validade definida";
  return `válida até ${new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })}`;
}

export interface ProposalsPanelProps {
  opportunityId?: string;
  /**
   * Achado real desta fase: o card "Situação atual" da aba "Visão geral" lê
   * opportunity.latestProposalSummary de um useState carregado uma única vez no mount de
   * OpportunityDetailPage — sem este callback, o resumo real fica desatualizado no cliente
   * até um reload manual, mesmo o backend já tendo persistido a mudança via
   * OpportunitiesService.update. Chamado após criar uma proposta e após qualquer mudança
   * real de status.
   */
  onSummaryChanged?: () => void;
}

/**
 * Aba "Propostas" real da Oportunidade 360 (Fase 8, doc 10 §3) — antes um placeholder
 * honesto (`ModuleNotBuiltYet`, apontando para esta fase); agora lista propostas reais
 * (`GET /proposals?opportunityId=`) e permite criar uma nova (`CreateProposalDialog`) e
 * avançar o status real de uma proposta existente (`PATCH /proposals/:id`) — cada mudança de
 * status atualiza `opportunities.latestProposalSummary` (cross-módulo via
 * `OpportunitiesService.update`, nunca escrita direta), refletindo também na aba "Visão
 * geral" (card "Situação atual").
 */
export function ProposalsPanel({ opportunityId, onSummaryChanged }: ProposalsPanelProps) {
  const [proposals, setProposals] = useState<ProposalListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!opportunityId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    listProposalsByOpportunity(opportunityId).then(
      (data) => {
        if (!cancelled) {
          setProposals(data);
          setLoading(false);
        }
      },
      (err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Não foi possível carregar as propostas.");
          setLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [opportunityId, generation]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  async function advanceStatus(proposal: ProposalListItemDto, status: ProposalStatus) {
    setBusyId(proposal.id);
    setError(null);
    try {
      await updateProposal(proposal.id, { status });
      refetch();
      onSummaryChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  if (!opportunityId) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="font-sans text-xs text-text-muted">
          {loading ? "Carregando…" : `${proposals.length} ${proposals.length === 1 ? "proposta" : "propostas"}`}
        </span>
        <CreateProposalDialog
          opportunityId={opportunityId}
          onCreated={() => {
            refetch();
            onSummaryChanged?.();
          }}
        />
      </div>
      {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
      {loading ? (
        <p className="font-sans text-xs text-text-muted">Carregando…</p>
      ) : proposals.length === 0 ? (
        <p className="font-sans text-xs text-text-muted">Nenhuma proposta criada ainda para esta oportunidade.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {proposals.map((proposal) => (
            <div key={proposal.id} className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text">
                  Proposta v{proposal.version} · {formatCurrencyBRL(proposalTotalValueNumber(proposal))}
                </span>
                <Badge variant={STATUS_VARIANT[proposal.status]}>{STATUS_LABEL[proposal.status]}</Badge>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                {proposal.itemCount} {proposal.itemCount === 1 ? "item" : "itens"} · {formatValidUntil(proposal.validUntil)}
                {proposal.responsibleUserName ? ` · responsável: ${proposal.responsibleUserName}` : ""}
              </span>
              {proposal.conditions ? <span className="font-sans text-[11px] text-text-muted">{proposal.conditions}</span> : null}
              {proposal.status === "rascunho" || proposal.status === "enviada" ? (
                <div className="flex justify-end gap-2 pt-1">
                  {proposal.status === "rascunho" ? (
                    <Button variant="secondary" className="h-7 px-2 text-xs" disabled={busyId === proposal.id} onClick={() => void advanceStatus(proposal, "enviada")}>
                      {busyId === proposal.id ? "Enviando…" : "Marcar como enviada"}
                    </Button>
                  ) : (
                    <>
                      <Button variant="secondary" className="h-7 px-2 text-xs" disabled={busyId === proposal.id} onClick={() => void advanceStatus(proposal, "recusada")}>
                        Marcar como recusada
                      </Button>
                      <Button variant="primary" className="h-7 px-2 text-xs" disabled={busyId === proposal.id} onClick={() => void advanceStatus(proposal, "aceita")}>
                        Marcar como aceita
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
