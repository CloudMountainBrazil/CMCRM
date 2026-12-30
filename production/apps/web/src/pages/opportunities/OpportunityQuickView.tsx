import { useAbasDoCmpcp } from "./useAbasDoCmpcp.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { useNavigate } from "@tanstack/react-router";
import { resumoDaProposta } from "../proposals/format.js";
import { useEffect, type ReactNode } from "react";
import { opportunityOriginLabel, type OpportunityListItemDto } from "../../api/opportunities.js";
import { DEAL_TYPE_LABEL, type DealType } from "../../api/pipelines.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  formatCloseDate,
  formatCurrencyBRL,
  formatRelative,
  opportunityRiskLevel,
  opportunityValueNumber,
} from "./format.js";
import { guardarPrevia } from "./previa.js";
import { Badge, Button, Dialog } from "./ui.js";

/** Atalho para uma aba real da 360 (`TAB_VALUES` em `OpportunityDetailPage.tsx`) — nunca inventar aba nova aqui. */
const QUICK_VIEW_SHORTCUTS: { tab: string; label: string }[] = [
  { tab: "visao", label: "Visão geral" },
  { tab: "propostas", label: "Propostas" },
  { tab: "produtos", label: "Produtos" },
  { tab: "mensagens", label: "Mensagens" },
];

/** O atalho Mensagens aparece e some junto com a aba. */
function useAtalhos(opportunityId: string | undefined) {
  const { visiveis } = useAbasDoCmpcp(opportunityId);
  return QUICK_VIEW_SHORTCUTS.filter((atalho) => visiveis || atalho.tab !== "mensagens");
}

/** Cartão — mesma anatomia nos seis blocos (borda, cantos, título, `h-full` para igualar altura na mesma linha). */
function QuickViewCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3">
      <h3 className="type-card-title text-text">{title}</h3>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  );
}

/** Rótulo em cima, valor embaixo — nunca colados na mesma linha (feedback do dono, 12/10). */
function QuickViewField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="type-eyebrow text-text-muted">{label}</span>
      <span className="type-body text-text">{value}</span>
    </div>
  );
}

export interface OpportunityQuickViewProps {
  opportunity: OpportunityListItemDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Elemento (cartão do kanban ou linha da tabela) que abriu o popup — o foco volta para ele ao fechar. */
  triggerRef: { current: HTMLElement | null };
}

/**
 * Popup central de leitura rápida — SUBSTITUI a gaveta lateral (`OpportunitySidePanel`,
 * feedback do dono 12/10: "quando clicar em uma oportunidade, ele deve abrir num popup...
 * cards simetricos"). Mesma fonte de dados do item da lista (`OpportunityListItemDto`), SEM
 * fetch próprio — se o campo não existe no DTO, mostra "—" em vez de sumir a linha (simetria).
 */
export function OpportunityQuickView({
  opportunity,
  open,
  onOpenChange,
  triggerRef,
}: OpportunityQuickViewProps) {
  const navigate = useNavigate();
  const atalhos = useAtalhos(open ? opportunity?.id : undefined);
  // Traz o código da tela 360 enquanto a pessoa lê o popup, para "Abrir 360" não esperar por ele.
  useEffect(() => {
    if (open) void import("./OpportunityDetailPage.js").catch(() => undefined);
  }, [open]);
  if (!opportunity) return null;

  const isClosed = opportunity.status !== "aberta";
  const riskLevel = opportunityRiskLevel(opportunity);

  function goTo360(tab?: string) {
    onOpenChange(false);
    guardarPrevia(opportunity!);
    void navigate({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: opportunity!.id },
      search: tab && tab !== "visao" ? { tab } : {},
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={opportunity.name}
      description={`${opportunity.companyName} · ${opportunity.stageName}`}
      className="max-w-[960px]"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        triggerRef.current?.focus();
      }}
      footer={
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Fechar
          </Button>
          <Button variant="primary" onClick={() => goTo360()}>
            Abrir 360
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <QuickViewCard title="Comercial">
          <QuickViewField
            label="Valor"
            value={formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency)}
          />
          <QuickViewField label="Etapa" value={opportunity.stageName} />
          <QuickViewField label="Tipo" value={DEAL_TYPE_LABEL[opportunity.dealType as DealType]} />
          <QuickViewField label="Origem" value={opportunityOriginLabel(opportunity.origin)} />
        </QuickViewCard>

        <QuickViewCard title="Pessoas">
          <QuickViewField label="Responsável" value={opportunity.ownerName ?? "—"} />
          <QuickViewField label="Pré-vendas" value={opportunity.presalesUserName ?? "—"} />
          <div className="flex flex-col gap-0.5">
            <span className="type-eyebrow text-text-muted">Empresa</span>
            <button
              type="button"
              className="w-fit text-left font-sans type-body text-accent hover:underline"
              onClick={() =>
                void navigate({
                  to: "/app/companies/$companyId",
                  params: { companyId: opportunity.companyId },
                })
              }
            >
              {opportunity.companyName}
            </button>
          </div>
        </QuickViewCard>

        <QuickViewCard title="Prazo e ação">
          <QuickViewField
            label={isClosed ? "Encerramento" : "Previsão de fechamento"}
            value={
              isClosed
                ? [formatCloseDate(opportunity.expectedCloseDate), opportunity.outcomeReason]
                    .filter(Boolean)
                    .join(" · ")
                : formatCloseDate(opportunity.expectedCloseDate)
            }
          />
          <QuickViewField label="Próxima ação" value={opportunity.nextAction ?? "—"} />
        </QuickViewCard>

        <QuickViewCard title="Riscos">
          {opportunity.risks.length > 0 ? (
            <>
              <div className="flex items-center justify-between">
                <span className="type-eyebrow text-text-muted">Nível</span>
                <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>
                  {OPPORTUNITY_RISK_LABEL[riskLevel]}
                </Badge>
              </div>
              {opportunity.risks.map((risk, index) => (
                <div
                  key={index}
                  className="flex items-start gap-1.5 font-sans type-aux text-warning"
                >
                  <span aria-hidden="true">⚠</span>
                  <span>{textoDaIA(risk)}</span>
                </div>
              ))}
            </>
          ) : (
            <span className="font-sans type-aux text-text-muted">Nenhum risco sinalizado.</span>
          )}
        </QuickViewCard>

        <QuickViewCard title="Situação atual">
          {opportunity.latestProposalSummary ? (
            <p className="font-sans type-body text-text">
              {resumoDaProposta(
                opportunity.latestProposalSummary,
                opportunity.latestProposalPresalesEstado,
              )}
            </p>
          ) : (
            <QuickViewField
              label="Último contato"
              value={formatRelative(opportunity.lastContactAt)}
            />
          )}
        </QuickViewCard>

        <QuickViewCard title="Atalhos">
          <div className="flex flex-col gap-1.5">
            {atalhos.map((shortcut) => (
              <button
                key={shortcut.tab}
                type="button"
                className="w-fit font-sans type-body text-accent hover:underline"
                onClick={() => goTo360(shortcut.tab)}
              >
                {shortcut.label}
              </button>
            ))}
          </div>
        </QuickViewCard>
      </div>
    </Dialog>
  );
}
