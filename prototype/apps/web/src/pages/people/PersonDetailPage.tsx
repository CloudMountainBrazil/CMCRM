import { useNavigate } from "@tanstack/react-router";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "design-system";
import type { Person } from "mock-data";
import { STAKEHOLDER_ROLE_LABEL, STAKEHOLDER_STANCE_LABEL } from "../opportunities/format";
import { companyRoute, formatDaysAgo, opportunityRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const INFLUENCE_VARIANT: Record<Person["influence"], BadgeVariant> = { alta: "success", media: "warning", baixa: "inactive" };
const INFLUENCE_LABEL: Record<Person["influence"], string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

const RELATIONSHIP_LABEL: Record<NonNullable<Person["relationshipStrength"]>, string> = { forte: "Forte", media: "Média", fraca: "Fraca" };

const REFERENCE_NOW = new Date("2026-07-28T18:00:00.000Z");

/**
 * Carlos Mendes (Fase 13, doc 05 §5/§6.4, doc 08 item 68) — única rota de
 * detalhe de pessoa exigida, pinada ao stakeholder real mais relevante do
 * dataset (decisor técnico da Atlas Engenharia, já usado nas Fases 8/9/10
 * como stakeholder-chave). Cruza as oportunidades reais onde ele aparece em
 * `Opportunity.stakeholders`, sem inventar histórico.
 */
export function PersonDetailPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();

  const person = data.people.find((candidate) => candidate.id === "person-carlos-mendes") ?? null;

  if (data.loading) {
    return (
      <div className="mx-auto flex max-w-[900px] flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (!person) {
    return (
      <div className="mx-auto flex max-w-[900px] flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Pessoa não encontrada"
          description="Este contato não existe no cenário de dados atual."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/people" })}>
              Voltar para Pessoas
            </Button>
          }
        />
      </div>
    );
  }

  const currentLink = person.companyLinks.find((link) => link.isCurrent);
  const company = data.companies.find((candidate) => candidate.id === currentLink?.companyId);
  const linkedOpportunities = data.opportunities
    .map((opportunity) => ({ opportunity, stakeholder: opportunity.stakeholders.find((stakeholder) => stakeholder.personId === person.id) }))
    .filter((entry): entry is { opportunity: (typeof data.opportunities)[number]; stakeholder: NonNullable<(typeof entry)["stakeholder"]> } => Boolean(entry.stakeholder));

  return (
    <div className="mx-auto flex max-w-[900px] flex-col gap-4 px-6 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-xs text-text-muted">
            <button type="button" className="hover:underline" onClick={() => navigate({ to: "/app/people" })}>
              Pessoas
            </button>{" "}
            / {person.name}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-text">{person.name}</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {person.title}
            {company ? (
              <>
                {" · "}
                <button type="button" className="text-accent hover:underline" onClick={() => navigate({ to: companyRoute(company.id) })}>
                  {company.name}
                </button>
              </>
            ) : null}
          </p>
        </div>
        <Badge variant={INFLUENCE_VARIANT[person.influence]}>Influência {INFLUENCE_LABEL[person.influence]}</Badge>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Contato</h4>
          <p className="font-sans text-xs text-text">{person.emails.join(", ")}</p>
          {person.phones && person.phones.length > 0 ? <p className="font-sans text-xs text-text-muted">{person.phones.join(", ")}</p> : null}
        </div>
        <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Perfil de decisão</h4>
          <p className="font-sans text-xs text-text">{STAKEHOLDER_ROLE_LABEL[person.decisionRole]}</p>
          <p className="font-sans text-xs text-text-muted">
            Relacionamento: {person.relationshipStrength ? RELATIONSHIP_LABEL[person.relationshipStrength] : "—"}
            {person.lastInteractionAt ? ` · última interação ${formatDaysAgo(Math.floor((REFERENCE_NOW.getTime() - new Date(person.lastInteractionAt).getTime()) / 86400000))}` : ""}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Oportunidades com este stakeholder ({linkedOpportunities.length})</h4>
        {linkedOpportunities.length === 0 ? (
          <p className="font-sans text-xs text-text-muted">Nenhuma oportunidade aberta tem este contato mapeado como stakeholder.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {linkedOpportunities.map(({ opportunity, stakeholder }) => (
              <button
                key={opportunity.id}
                type="button"
                onClick={() => navigate({ to: opportunityRoute(opportunity.id) })}
                className="flex items-center justify-between py-2 text-left font-sans text-xs hover:text-accent"
              >
                <span className="font-semibold text-text">{opportunity.name}</span>
                <span className="text-text-muted">{STAKEHOLDER_STANCE_LABEL[stakeholder.stance]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
