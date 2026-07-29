import type { Person, Stakeholder } from "mock-data";
import { buildHierarchyChains, type HierarchyNode } from "./format";

const STANCE_LABEL: Record<Stakeholder["stance"], string> = {
  favoravel: "Favorável",
  neutro: "Neutro",
  contrario: "Detrator",
  desconhecido: "Desconhecido",
};

const STANCE_TEXT_CLASS: Record<Stakeholder["stance"], string> = {
  favoravel: "text-success",
  neutro: "text-warning",
  contrario: "text-danger",
  desconhecido: "text-text-muted",
};

const STANCE_BORDER_CLASS: Record<Stakeholder["stance"], string> = {
  favoravel: "border-t-success",
  neutro: "border-t-warning",
  contrario: "border-t-danger",
  desconhecido: "border-t-neutral-300",
};

const INFLUENCE_SEGMENTS: Record<Stakeholder["influence"], number> = {
  alta: 3,
  media: 2,
  baixa: 1,
};

function InfluenceBars({ influence }: { influence: Stakeholder["influence"] }) {
  const filled = INFLUENCE_SEGMENTS[influence];
  return (
    <div className="mt-1 flex gap-0.5" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <span key={index} className={`h-1 w-3.5 rounded-sm ${index < filled ? "bg-accent" : "bg-neutral-200"}`} />
      ))}
    </div>
  );
}

function HierarchyNodeCard({ node, people }: { node: HierarchyNode; people: Person[] }) {
  const person = people.find((candidate) => candidate.id === node.stakeholder.personId);
  const link = person?.companyLinks[0];
  return (
    <div className="flex flex-col items-center">
      <div
        className={`flex w-[168px] flex-col gap-0.5 rounded-lg border border-t-[3px] border-border bg-surface px-2.5 py-2 ${STANCE_BORDER_CLASS[node.stakeholder.stance]}`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-sans text-xs font-semibold text-text">{person?.name ?? node.stakeholder.personId}</span>
          <span className={`font-sans text-[9.5px] font-bold uppercase tracking-wide ${STANCE_TEXT_CLASS[node.stakeholder.stance]}`}>
            {STANCE_LABEL[node.stakeholder.stance]}
          </span>
        </div>
        <span className="font-sans text-[10.5px] text-text-muted">
          {person?.title ?? link?.title ?? "—"}
        </span>
        <InfluenceBars influence={node.stakeholder.influence} />
      </div>
      {node.children.map((child) => (
        <div key={child.stakeholder.personId} className="flex flex-col items-center">
          <span className="h-4 w-[1.5px] bg-border" aria-hidden="true" />
          <HierarchyNodeCard node={child} people={people} />
        </div>
      ))}
    </div>
  );
}

export interface HierarchyMapProps {
  stakeholders: Stakeholder[];
  people: Person[];
}

/**
 * Hierarquia com mapa de influência (`empresas-v1.html` `.org-columns`) —
 * doc 07 §2.9 item 3. Só renderiza colunas para cadeias com dado real
 * (`Stakeholder.reportsTo`); o chamador (`AccountStrategy`) decide se a
 * seção inteira aparece quando não há stakeholders (doc 08, decisão 37).
 */
export function HierarchyMap({ stakeholders, people }: HierarchyMapProps) {
  const chains = buildHierarchyChains(stakeholders);
  return (
    <div>
      <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        Hierarquia e mapa de influência
      </span>
      <div className="flex flex-wrap justify-center gap-7 px-1 pb-1 pt-2.5">
        {chains.map((chain) => (
          <HierarchyNodeCard key={chain.stakeholder.personId} node={chain} people={people} />
        ))}
      </div>
      <div className="flex flex-wrap gap-3.5 border-t border-border pt-2 font-sans text-[10.5px] text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-success" />
          Favorável
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-warning" />
          Neutro
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-danger" />
          Detrator
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-accent" />
          Barras = nível de influência
        </span>
      </div>
    </div>
  );
}
