import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { EventManager, type CalendarEvent, type EventManagerHandle } from "./EventManager.js";

beforeAll(() => {
  // O Dialog mede o próprio tamanho; jsdom não tem ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const pessoas = [
  { id: "u-ana", name: "Ana Vendas" },
  { id: "u-beto", name: "Beto Pré-vendas" },
];

function hoje(hora: number): Date {
  const d = new Date();
  d.setHours(hora, 0, 0, 0);
  return d;
}

function evento(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "ev-1",
    title: "Reunião de proposta",
    startTime: hoje(10),
    endTime: hoje(11),
    color: "ciano",
    ownerUserId: "u-dono",
    attendeeUserIds: ["u-ana"],
    ...overrides,
  };
}

/**
 * CRM-NEG D3 (HML58, D7; decisão do dono, CRM-V): "dono e participantes veem; só o dono
 * escreve". O diálogo de criar tem o campo Participantes; o participante abre o evento só
 * para leitura (sem Salvar nem Remover); o dono edita.
 */
describe("EventManager — CRM-NEG D3 (participantes)", () => {
  it("criar evento: escolhe participantes e os ids vão no onEventCreate", async () => {
    const ref = createRef<EventManagerHandle>();
    const onEventCreate = vi.fn().mockResolvedValue(undefined);
    render(<EventManager ref={ref} participantOptions={pessoas} onEventCreate={onEventCreate} />);
    act(() => ref.current!.openCreateDialog());
    fireEvent.change(await screen.findByPlaceholderText("Título do evento"), {
      target: { value: "Kickoff" },
    });
    fireEvent.change(screen.getByLabelText("Início"), { target: { value: "2026-12-10T10:00" } });
    fireEvent.change(screen.getByLabelText("Fim"), { target: { value: "2026-12-10T11:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Ana Vendas" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));
    await waitFor(() => expect(onEventCreate).toHaveBeenCalledTimes(1));
    expect(onEventCreate.mock.calls[0]![0].attendeeUserIds).toEqual(["u-ana"]);
    // Primeiro teste do arquivo: carrega o Dialog e a lista de pessoas a frio. No runner da
    // esteira (carga em paralelo) passou de 5 s (5,9 s medidos); 20 s é folga, não mascara falha.
  }, 20_000);

  it("participante: o evento abre só leitura, sem Salvar nem Remover", async () => {
    render(
      <EventManager
        defaultView="list"
        participantOptions={pessoas}
        events={[evento({ readOnly: true })]}
      />,
    );
    fireEvent.click(await screen.findByText("Reunião de proposta"));
    expect(await screen.findByText(/só o responsável pode alterá-lo/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Fechar" }).length).toBeGreaterThan(0);
    // CRM-FINAL1 D10: a descrição não promete edição a quem só lê; participantes não vão em caixa alta.
    expect(screen.getByText("Ver os detalhes do evento")).toBeTruthy();
    expect(screen.queryByText("Ver e editar os detalhes do evento")).toBeNull();
    expect(screen.getByRole("button", { name: "Ana Vendas" }).className).not.toContain(
      "type-badge",
    );
    expect((screen.getByPlaceholderText("Título do evento") as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it("dono: o evento abre editável (Salvar e Remover) e mostra os participantes marcados", async () => {
    render(
      <EventManager
        defaultView="list"
        participantOptions={pessoas}
        events={[evento({ readOnly: false })]}
      />,
    );
    fireEvent.click(await screen.findByText("Reunião de proposta"));
    expect(await screen.findByRole("button", { name: "Salvar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remover" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ana Vendas" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});
