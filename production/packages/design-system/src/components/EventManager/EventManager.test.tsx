import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventManager, type CalendarEvent } from "./EventManager";

function at(hour: number): Date {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date;
}

const baseEvents: CalendarEvent[] = [
  {
    id: "ev-1",
    title: "Reunião de kickoff",
    startTime: at(9),
    endTime: at(10),
    color: "azul",
    category: "Reunião",
    tags: ["Trabalho"],
  },
  {
    id: "ev-2",
    title: "Revisão de contrato",
    startTime: at(14),
    endTime: at(15),
    color: "verde",
    category: "Tarefa",
    tags: ["Urgente"],
  },
];

describe("EventManager", () => {
  it("renderiza a view Lista com os eventos informados", () => {
    render(<EventManager events={baseEvents} defaultView="list" />);
    expect(screen.getByText("Reunião de kickoff")).toBeTruthy();
    expect(screen.getByText("Revisão de contrato")).toBeTruthy();
  });

  it("mostra estado vazio quando não há eventos", () => {
    render(<EventManager events={[]} defaultView="list" />);
    expect(screen.getByText("Nenhum evento encontrado")).toBeTruthy();
  });

  it("filtra eventos pela busca", async () => {
    const user = userEvent.setup();
    render(<EventManager events={baseEvents} defaultView="list" />);
    await user.type(screen.getByPlaceholderText("Buscar eventos…"), "kickoff");
    expect(screen.getByText("Reunião de kickoff")).toBeTruthy();
    expect(screen.queryByText("Revisão de contrato")).toBeNull();
  });

  it("cria um evento novo em memória e chama onEventCreate", async () => {
    const user = userEvent.setup();
    const onEventCreate = vi.fn();
    render(<EventManager events={[]} defaultView="list" onEventCreate={onEventCreate} />);

    await user.click(screen.getByRole("button", { name: "Novo evento" }));
    await user.type(screen.getByLabelText("Título"), "Evento de teste");

    fireEvent.change(screen.getByLabelText("Início"), { target: { value: "2026-09-01T09:00" } });
    fireEvent.change(screen.getByLabelText("Fim"), { target: { value: "2026-09-01T10:00" } });

    await user.click(screen.getByRole("button", { name: "Criar" }));

    expect(onEventCreate).toHaveBeenCalledTimes(1);
    expect(onEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Evento de teste" }),
    );
    expect(screen.getByText("Evento de teste")).toBeTruthy();
  });

  it("abre o evento existente via teclado (Enter no card) e permite editar/excluir", async () => {
    const user = userEvent.setup();
    const onEventDelete = vi.fn();
    render(<EventManager events={baseEvents} defaultView="list" onEventDelete={onEventDelete} />);

    const card = screen.getByText("Reunião de kickoff").closest('[role="button"]') as HTMLElement;
    card.focus();
    await user.keyboard("{Enter}");

    const dialog = await screen.findByText("Detalhes do evento");
    expect(dialog).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Remover" }));
    expect(onEventDelete).toHaveBeenCalledWith("ev-1");
    expect(screen.queryByText("Reunião de kickoff")).toBeNull();
  });

  it("alterna para a view Mês pelo seletor desktop", async () => {
    const user = userEvent.setup();
    render(<EventManager events={baseEvents} defaultView="list" />);
    await user.click(screen.getByRole("button", { name: /Mês/ }));
    expect(screen.getAllByText("Dom").length).toBeGreaterThan(0);
  });

  it("filtro de categoria esconde eventos de outra categoria", async () => {
    const user = userEvent.setup();
    render(<EventManager events={baseEvents} defaultView="list" />);

    await user.click(screen.getByRole("button", { name: /Categorias/ }));
    const menu = await screen.findByText("Filtrar por categorias");
    const menuRoot = menu.closest('[role="menu"]') ?? document.body;
    await user.click(within(menuRoot as HTMLElement).getByText("Tarefa"));

    expect(screen.getByText("Revisão de contrato")).toBeTruthy();
    expect(screen.queryByText("Reunião de kickoff")).toBeNull();
  });
});
