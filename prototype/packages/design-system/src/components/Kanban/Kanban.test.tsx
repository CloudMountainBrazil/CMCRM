import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KanbanBoard } from "./Kanban";
import type { KanbanCardData, KanbanColumn } from "./Kanban";

interface Card extends KanbanCardData {
  title: string;
}

const columns: KanbanColumn[] = [
  { id: "a", title: "Coluna A" },
  { id: "b", title: "Coluna B" },
  { id: "c", title: "Coluna C" },
];

const cards: Card[] = [
  { id: "card-1", columnId: "a", title: "Card 1" },
  { id: "card-2", columnId: "b", title: "Card 2" },
];

describe("KanbanBoard", () => {
  it("renderiza colunas e cartões nas colunas corretas", () => {
    render(
      <KanbanBoard
        columns={columns}
        cards={cards}
        onCardMove={vi.fn()}
        cardAriaLabel={(card) => card.title}
        renderCard={(card) => <span>{card.title}</span>}
      />,
    );

    expect(screen.getByText("Coluna A")).toBeTruthy();
    expect(screen.getByText("Coluna B")).toBeTruthy();
    expect(screen.getByText("Coluna C")).toBeTruthy();
    expect(screen.getByText("Card 1")).toBeTruthy();
    expect(screen.getByText("Card 2")).toBeTruthy();
  });

  it("move o cartão para a próxima coluna com a seta direita do teclado", async () => {
    const user = userEvent.setup();
    const onCardMove = vi.fn();
    render(
      <KanbanBoard
        columns={columns}
        cards={cards}
        onCardMove={onCardMove}
        cardAriaLabel={(card) => card.title}
        renderCard={(card) => <span>{card.title}</span>}
      />,
    );

    screen.getByRole("group", { name: "Card 1" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(onCardMove).toHaveBeenCalledWith("card-1", "b");
  });

  it("move o cartão para a coluna anterior com a seta esquerda e não ultrapassa o limite", async () => {
    const user = userEvent.setup();
    const onCardMove = vi.fn();
    render(
      <KanbanBoard
        columns={columns}
        cards={cards}
        onCardMove={onCardMove}
        cardAriaLabel={(card) => card.title}
        renderCard={(card) => <span>{card.title}</span>}
      />,
    );

    const firstCard = screen.getByRole("group", { name: "Card 1" });
    firstCard.focus();
    await user.keyboard("{ArrowLeft}");
    expect(onCardMove).not.toHaveBeenCalled();

    screen.getByRole("group", { name: "Card 2" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(onCardMove).toHaveBeenCalledWith("card-2", "a");
  });
});
