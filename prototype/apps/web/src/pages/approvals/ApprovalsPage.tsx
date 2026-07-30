import { useState } from "react";
import { Badge, Button, EmptyState, SkeletonStack } from "design-system";
import type { Approval, ApprovalItemStatus } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { formatRelativeLong } from "../communications/format";
import { useMeetingsData } from "../meetings/useMeetingsData";
import { APPROVAL_TABS, approvalsForTab, requesterLabel, type ApprovalTab } from "./format";

const APPROVALS_REFERENCE_NOW = new Date("2026-07-28T21:00:00.000Z");

interface ItemOverride {
  [approvalId: string]: Record<string, ApprovalItemStatus>;
}

function readTabFromUrl(): ApprovalTab {
  const value = new URLSearchParams(window.location.search).get("tab");
  return (APPROVAL_TABS.find((tab) => tab.id === value)?.id as ApprovalTab | undefined) ?? "minhas";
}

/**
 * Aprovações (Fase 10, `/app/approvals`, doc 05 §5/§9.6/§13). Quatro cartões
 * reais (doc 07 §2.15 mostra 3 como exemplo ilustrativo do wireframe; o 4º,
 * `approval-desconto-nova-rota`, já existia desde a Fase 3 como base do
 * cenário "aprovacao-parcial"). Aprovações com mais de um item ganham
 * controles individuais de Aprovar/Rejeitar por item — é o que sustenta a
 * interação "aprovar parcialmente" (doc 05 §9.6) de forma real e ao vivo,
 * reproduzindo o mesmo resultado do cenário 13 sem depender dele.
 */
export function ApprovalsPage() {
  const data = useMeetingsData();
  const { showToast } = useToast();
  const [tab, setTab] = useState<ApprovalTab>(readTabFromUrl);
  const [itemOverrides, setItemOverrides] = useState<ItemOverride>({});
  const [cardOverrides, setCardOverrides] = useState<Record<string, "aprovada" | "rejeitada">>({});

  if (data.loading) {
    return (
      <div className="mx-auto max-w-[900px] px-6 py-8">
        <SkeletonStack />
      </div>
    );
  }

  const pendingCount = data.approvals.filter((approval) => resolvedStatus(approval, itemOverrides, cardOverrides) === "pendente" || resolvedStatus(approval, itemOverrides, cardOverrides) === "parcial").length;
  const visible = approvalsForTab(data.approvals, tab);

  function resolvedItemStatus(approval: Approval, itemId: string): ApprovalItemStatus {
    return itemOverrides[approval.id]?.[itemId] ?? approval.items.find((item) => item.id === itemId)?.status ?? "pendente";
  }

  function setItemStatus(approval: Approval, itemId: string, status: ApprovalItemStatus) {
    setItemOverrides((current) => ({ ...current, [approval.id]: { ...current[approval.id], [itemId]: status } }));
  }

  function approveWhole(approval: Approval) {
    setCardOverrides((current) => ({ ...current, [approval.id]: "aprovada" }));
    showToast(`"${approval.subject}" aprovada.`);
  }

  function rejectWhole(approval: Approval) {
    setCardOverrides((current) => ({ ...current, [approval.id]: "rejeitada" }));
    showToast(`"${approval.subject}" rejeitada.`);
  }

  return (
    <div className="mx-auto flex max-w-[900px] flex-col gap-3.5 px-6 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text">Aprovações</h1>
        <span className="font-sans text-xs text-text-muted">{pendingCount} pendentes</span>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist">
        {APPROVAL_TABS.map((tabOption) => (
          <button
            key={tabOption.id}
            type="button"
            role="tab"
            aria-pressed={tab === tabOption.id}
            className={`rounded-full border px-3 py-1.5 font-sans text-xs font-medium transition-colors ${
              tab === tabOption.id ? "border-accent bg-accent text-accent-contrast" : "border-border bg-surface text-text-muted hover:bg-mist"
            }`}
            onClick={() => setTab(tabOption.id)}
          >
            {tabOption.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState title="Nenhuma aprovação nesta fila" description="Não há solicitações nesta categoria no momento." />
      ) : (
        visible.map((approval) => (
          <ApprovalCard
            key={approval.id}
            approval={approval}
            resolvedItemStatus={resolvedItemStatus}
            setItemStatus={setItemStatus}
            cardStatus={cardOverrides[approval.id]}
            onApproveWhole={() => approveWhole(approval)}
            onRejectWhole={() => rejectWhole(approval)}
            onDefer={() => showToast(`"${approval.subject}" adiada.`)}
            onEdit={() => showToast("Edição fora do escopo do protótipo.")}
          />
        ))
      )}
    </div>
  );
}

function resolvedStatus(approval: Approval, itemOverrides: ItemOverride, cardOverrides: Record<string, "aprovada" | "rejeitada">): Approval["status"] {
  const cardOverride = cardOverrides[approval.id];
  if (cardOverride) return cardOverride;
  if (approval.items.length <= 1) return approval.status;
  const statuses = approval.items.map((item) => itemOverrides[approval.id]?.[item.id] ?? item.status);
  if (statuses.every((status) => status === "aprovado")) return "aprovada";
  if (statuses.every((status) => status === "rejeitado")) return "rejeitada";
  if (statuses.some((status) => status !== "pendente")) return "parcial";
  return "pendente";
}

function statusBadge(status: Approval["status"]): { label: string; variant: "success" | "warning" | "danger" | "inactive" } {
  if (status === "aprovada") return { label: "Aprovada", variant: "success" };
  if (status === "rejeitada") return { label: "Rejeitada", variant: "danger" };
  if (status === "parcial") return { label: "Aprovada parcialmente", variant: "warning" };
  return { label: "Pendente", variant: "inactive" };
}

interface ApprovalCardProps {
  approval: Approval;
  resolvedItemStatus: (approval: Approval, itemId: string) => ApprovalItemStatus;
  setItemStatus: (approval: Approval, itemId: string, status: ApprovalItemStatus) => void;
  cardStatus: "aprovada" | "rejeitada" | undefined;
  onApproveWhole: () => void;
  onRejectWhole: () => void;
  onDefer: () => void;
  onEdit: () => void;
}

function ApprovalCard({ approval, resolvedItemStatus, setItemStatus, cardStatus, onApproveWhole, onRejectWhole, onDefer, onEdit }: ApprovalCardProps) {
  const multiItem = approval.items.length > 1;
  const overallStatus = cardStatus ?? (multiItem ? deriveMultiStatus(approval, resolvedItemStatus) : approval.status);
  const badge = statusBadge(overallStatus);
  const resolved = overallStatus === "aprovada" || overallStatus === "rejeitada";

  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-4 py-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-sans text-[13px] font-semibold text-text">{approval.subject}</div>
          <div className="font-sans text-[11px] text-text-muted">
            {requesterLabel(approval, undefined)} · {formatRelativeLong(approval.createdAt, APPROVALS_REFERENCE_NOW)}
          </div>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      {approval.diff ? (
        <div className="overflow-x-auto rounded-ds border border-border">
          <table className="w-full border-collapse font-sans text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase text-text-muted">
                <th className="px-2.5 py-1.5 text-left">Campo</th>
                <th className="px-2.5 py-1.5 text-left">Atual</th>
                <th className="px-2.5 py-1.5 text-left">Proposto</th>
              </tr>
            </thead>
            <tbody>
              {approval.diff.map((row) => (
                <tr key={row.field} className="border-b border-border last:border-b-0">
                  <td className="px-2.5 py-1.5 text-text">{row.field}</td>
                  <td className="px-2.5 py-1.5 text-text-muted">{row.before ?? "—"}</td>
                  <td className="px-2.5 py-1.5 font-medium text-success">{row.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {multiItem ? (
        <div className="flex flex-col gap-2">
          {approval.items.map((item) => {
            const status = resolvedItemStatus(approval, item.id);
            return (
              <div key={item.id} className="flex items-center justify-between gap-2 rounded-ds border border-border px-3 py-2">
                <span className="font-sans text-xs text-text">{item.label}</span>
                {status === "pendente" ? (
                  <div className="flex gap-1.5">
                    <Button variant="danger" className="h-6 px-2 text-[11px]" onClick={() => setItemStatus(approval, item.id, "rejeitado")}>
                      Rejeitar
                    </Button>
                    <Button variant="primary" className="h-6 px-2 text-[11px]" onClick={() => setItemStatus(approval, item.id, "aprovado")}>
                      Aprovar
                    </Button>
                  </div>
                ) : (
                  <Badge variant={status === "aprovado" ? "success" : "danger"}>{status === "aprovado" ? "Aprovado" : "Rejeitado"}</Badge>
                )}
              </div>
            );
          })}
        </div>
      ) : approval.evidence ? (
        <p className="rounded-ds bg-neutral-50 px-3 py-2 font-sans text-xs italic text-text-soft">{approval.evidence}</p>
      ) : null}

      {!multiItem ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="danger" disabled={resolved} onClick={onRejectWhole}>
            Rejeitar
          </Button>
          <Button variant="secondary" disabled={resolved} onClick={onEdit}>
            Editar
          </Button>
          <Button variant="secondary" disabled={resolved} onClick={onDefer}>
            Adiar
          </Button>
          <Button variant="primary" disabled={resolved} onClick={onApproveWhole}>
            {approval.primaryActionLabel ?? "Aprovar"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function deriveMultiStatus(approval: Approval, resolvedItemStatus: (approval: Approval, itemId: string) => ApprovalItemStatus): Approval["status"] {
  const statuses = approval.items.map((item) => resolvedItemStatus(approval, item.id));
  if (statuses.every((status) => status === "aprovado")) return "aprovada";
  if (statuses.every((status) => status === "rejeitado")) return "rejeitada";
  if (statuses.some((status) => status !== "pendente")) return "parcial";
  return "pendente";
}
