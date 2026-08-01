import { useNavigate } from "@tanstack/react-router";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "design-system";
import type { PotentialLevel } from "mock-data";
import { companyRoute, formatCurrencyBRL } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const POTENTIAL_VARIANT: Record<PotentialLevel, BadgeVariant> = { alto: "success", medio: "warning", baixo: "inactive" };
const POTENTIAL_LABEL: Record<PotentialLevel, string> = { alto: "Alto", medio: "Médio", baixo: "Baixo" };

/**
 * Atlas Holding (Fase 13, doc 05 §5/§6.2, doc 08 item 68) — única rota de
 * detalhe de grupo econômico exigida, pinada ao grupo real (mesmo padrão
 * nomeado de `MeetingBeforePage`, item 50 do doc 08). Reaproveita o resumo
 * e os riscos já modelados em `fixtures/companies.ts` desde a Fase 3.
 */
export function GroupDetailPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();

  const group = data.economicGroups.find((candidate) => candidate.id === "eg-atlas-holding") ?? null;

  if (data.loading) {
    return (
      <div className="mx-auto flex max-w-[1000px] flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="mx-auto flex max-w-[1000px] flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Grupo não encontrado"
          description="Este grupo não existe no cenário de dados atual."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/groups" })}>
              Voltar para Grupos econômicos
            </Button>
          }
        />
      </div>
    );
  }

  const companies = data.companies.filter((company) => group.companyIds.includes(company.id));
  const ownerName = data.users.find((user) => user.id === group.ownerUserId)?.name ?? "—";

  return (
    <div className="mx-auto flex max-w-[1000px] flex-col gap-4 px-6 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-xs text-text-muted">
            <button type="button" className="hover:underline" onClick={() => navigate({ to: "/app/groups" })}>
              Grupos econômicos
            </button>{" "}
            / {group.name}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-text">{group.name}</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {group.sector} · {group.classification} · Responsável: {ownerName}
          </p>
        </div>
        <Badge variant={POTENTIAL_VARIANT[group.potential]}>Potencial {POTENTIAL_LABEL[group.potential]}</Badge>
      </div>

      {group.summary ? (
        <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Resumo</h4>
          <p className="font-sans text-xs text-text">{group.summary}</p>
        </div>
      ) : null}

      {group.risks && group.risks.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-ds border border-warning bg-warning-bg px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-warning">Riscos</h4>
          <ul className="list-inside list-disc font-sans text-xs text-text">
            {group.risks.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Empresas do grupo ({companies.length})</h4>
        <div className="flex flex-col divide-y divide-border">
          {companies.map((company) => {
            const openValue = data.opportunities
              .filter((opportunity) => opportunity.companyId === company.id && opportunity.status === "aberta")
              .reduce((total, opportunity) => total + opportunity.value, 0);
            return (
              <button
                key={company.id}
                type="button"
                onClick={() => navigate({ to: companyRoute(company.id) })}
                className="flex items-center justify-between py-2 text-left font-sans text-xs hover:text-accent"
              >
                <span className="font-semibold text-text">{company.name}</span>
                <span className="text-text-muted">{company.segment ?? company.sector}</span>
                <span>{openValue > 0 ? formatCurrencyBRL(openValue) : "—"}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
