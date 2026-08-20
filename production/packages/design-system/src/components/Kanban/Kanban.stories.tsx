import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { KanbanBoard } from "./Kanban";
import type { KanbanCardData, KanbanColumn } from "./Kanban";

interface OpportunityCard extends KanbanCardData {
  company: string;
  value: string;
  next?: string;
  risk?: string;
  outcome?: "won" | "lost";
  outcomeNote?: string;
  owner: string;
}

const columns: KanbanColumn[] = [
  { id: "novo-lead", title: "Novo Lead" },
  { id: "qualificacao", title: "Qualificação" },
  { id: "diagnostico", title: "Diagnóstico" },
  { id: "proposta-enviada", title: "Proposta Enviada" },
  { id: "negociacao", title: "Negociação" },
  { id: "ganhas", title: "Ganhas", tone: "success" },
  { id: "perdidas", title: "Perdidas", tone: "danger" },
];

const initialCards: OpportunityCard[] = [
  {
    id: "op-1",
    columnId: "novo-lead",
    company: "Horizonte Engenharia",
    value: "R$ 180.000",
    next: "Aguardando primeiro contato",
    owner: "Carla Nunes",
  },
  {
    id: "op-2",
    columnId: "qualificacao",
    company: "Orion Telecom",
    value: "R$ 310.000",
    risk: "Sem contato há 4 dias",
    owner: "Álvaro Sakae",
  },
  {
    id: "op-3",
    columnId: "diagnostico",
    company: "Renovação CFTV · Atlas",
    value: "R$ 210.000",
    next: "Reunião de diagnóstico · 01/ago",
    owner: "Álvaro Sakae",
  },
  {
    id: "op-4",
    columnId: "proposta-enviada",
    company: "Metrovia Mobilidade",
    value: "R$ 1.200.000",
    next: "Próx: amanhã",
    owner: "Bruno Lima",
  },
  {
    id: "op-5",
    columnId: "negociacao",
    company: "Expansão Data Center · Atlas",
    value: "R$ 850.000",
    risk: "Sem confirmação de prazo",
    owner: "Álvaro Sakae",
  },
  {
    id: "op-6",
    columnId: "negociacao",
    company: "Nova Rota Concessões",
    value: "R$ 640.000",
    next: "Próx: reunião de fechamento",
    owner: "Bruno Lima",
  },
  {
    id: "op-7",
    columnId: "ganhas",
    company: "Porto Sul Terminais",
    value: "R$ 420.000",
    outcome: "won",
    outcomeNote: "Fechada em 15/07/2026",
    owner: "Marina Costa",
  },
  {
    id: "op-8",
    columnId: "perdidas",
    company: "Vale Norte Mineração",
    value: "R$ 390.000",
    outcome: "lost",
    outcomeNote: "Perdida em 10/07/2026 — concorrente por preço",
    owner: "Bruno Lima",
  },
  {
    id: "op-9",
    columnId: "novo-lead",
    company: "Cerrado Logística",
    value: "R$ 95.000",
    next: "Aguardando primeiro contato",
    owner: "Carla Nunes",
  },
  {
    id: "op-10",
    columnId: "qualificacao",
    company: "Litoral Terminais",
    value: "R$ 265.000",
    next: "Reunião de qualificação · 04/ago",
    owner: "Marina Costa",
  },
  {
    id: "op-11",
    columnId: "diagnostico",
    company: "Serra Azul Energia",
    value: "R$ 480.000",
    next: "Diagnóstico agendado",
    owner: "Bruno Lima",
  },
  {
    id: "op-12",
    columnId: "proposta-enviada",
    company: "Atlas Engenharia · CFTV II",
    value: "R$ 150.000",
    next: "Aguardando retorno",
    owner: "Álvaro Sakae",
  },
];

function initials(name: string): string {
  return name
    .split(" ")
    .filter((part) => part.length > 2 || part === part.toUpperCase())
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function OpportunityCardContent({ card }: { card: OpportunityCard }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-sans text-[12.5px] font-semibold text-text">{card.company}</span>
      <span className="font-sans text-[13px] font-bold tabular-nums text-accent">{card.value}</span>
      {card.risk ? (
        <span className="flex items-center gap-1 font-sans text-[10.5px] text-warning">
          ⚠ {card.risk}
        </span>
      ) : null}
      {card.outcome === "won" ? (
        <span className="font-sans text-[10.5px] font-semibold text-success">
          ✓ {card.outcomeNote}
        </span>
      ) : null}
      {card.outcome === "lost" ? (
        <span className="font-sans text-[10.5px] text-danger">✕ {card.outcomeNote}</span>
      ) : null}
      {!card.risk && !card.outcome && card.next ? (
        <span className="font-sans text-[11px] text-text-soft">{card.next}</span>
      ) : null}
      <div className="mt-0.5 flex items-center justify-between font-sans text-[10.5px] text-text-muted">
        <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-mist text-[8px] font-bold text-accent">
          {initials(card.owner)}
        </span>
        <span>{card.owner}</span>
      </div>
    </div>
  );
}

const meta: Meta<typeof KanbanBoard<OpportunityCard>> = {
  title: "Dados/Kanban",
  component: KanbanBoard,
};

export default meta;

type Story = StoryObj<typeof KanbanBoard<OpportunityCard>>;

/**
 * A transformacao em si, no nivel do modulo: e o ultimo nivel de aninhamento que sobrava
 * (story > Board > moverCard > setCards > map). Como funcao pura ela tambem fica testavel.
 */
function comCardMovido(
  cards: OpportunityCard[],
  cardId: string,
  toColumnId: string,
): OpportunityCard[] {
  return cards.map((card) => (card.id === cardId ? { ...card, columnId: toColumnId } : card));
}

export const FunilDeOportunidades: Story = {
  render: () => {
    function Board() {
      const [cards, setCards] = useState(initialCards);
      /**
       * doc 19 Fase 6: o `setCards(current => current.map(...))` estava escrito dentro do
       * `onCardMove` de dentro do `render` de dentro do `Board` — quatro níveis. Nomeado, ele
       * também documenta o que a story está exercitando: mover um card entre colunas.
       */
      const moverCard = (cardId: string, toColumnId: string) => {
        setCards((current) => comCardMovido(current, cardId, toColumnId));
      };
      return (
        // sem largura fixa: o board deve caber sem scroll horizontal na largura real
        // disponível no canvas do Storybook a 1366px (~1334px após o padding padrão),
        // que já representa um espaço menor que o de uma página real (doc 05 §11)
        <div className="w-full max-w-[1366px]">
          <KanbanBoard
            columns={columns}
            cards={cards}
            cardAriaLabel={(card) => `${card.company}, ${card.value}`}
            onCardMove={moverCard}
            renderCard={(card) => <OpportunityCardContent card={card} />}
          />
        </div>
      );
    }
    return <Board />;
  },
};
