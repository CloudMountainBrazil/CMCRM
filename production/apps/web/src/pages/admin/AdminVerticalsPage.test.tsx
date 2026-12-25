import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

const api = vi.hoisted(() => ({
  listVerticals: vi.fn(),
  getVerticalUsage: vi.fn(),
  listUnlinkedVerticalTexts: vi.fn(),
  linkVerticalText: vi.fn(),
  updateVertical: vi.fn(),
  createVertical: vi.fn(),
  removeVertical: vi.fn(),
}));
vi.mock("../../api/verticals.js", () => api);
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const { AdminVerticalsPage } = await import("./AdminVerticalsPage.js");

const item = (id: string, name: string, sortOrder: number, used: boolean) => ({
  id,
  name,
  sortOrder,
  used,
  isActive: true,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.listVerticals.mockResolvedValue([
    { ...item("g", "Governo", 0, true), subverticals: [item("m", "Municipal", 0, true)] },
    { ...item("s", "Saúde", 1, false), subverticals: [] },
  ]);
  api.getVerticalUsage.mockResolvedValue({ g: 9 });
  api.listUnlinkedVerticalTexts.mockResolvedValue([
    { text: "saude", count: 7, matches: true },
    { text: "Governo Estadual", count: 3, matches: false },
  ]);
  api.updateVertical.mockResolvedValue({});
  api.linkVerticalText.mockResolvedValue({ linked: 7 });
});

describe("AdminVerticalsPage", () => {
  it("só o nunca usado se exclui; texto de nome igual vem selecionado e liga", async () => {
    render(<AdminVerticalsPage />);
    expect(await screen.findByText("9 oportunidades · 1 subvertical")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Excluir Governo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Excluir Saúde" })).toBeEnabled();

    const [igual, outro] = screen.getAllByRole("button", { name: "Ligar" });
    expect(outro).toBeDisabled();
    await userEvent.click(igual!);
    expect(api.linkVerticalText).toHaveBeenCalledWith("saude", "s");
  });

  it("subir uma vertical regrava só a ordem de quem mudou", async () => {
    render(<AdminVerticalsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Subir Saúde" }));
    await waitFor(() => expect(api.updateVertical).toHaveBeenCalledTimes(2));
    expect(api.updateVertical).toHaveBeenNthCalledWith(1, { sortOrder: 0 }, "s");
    expect(api.updateVertical).toHaveBeenNthCalledWith(2, { sortOrder: 1 }, "g");
  });

  it("falha ao carregar mostra o erro com nova tentativa", async () => {
    api.listVerticals.mockRejectedValue(new Error("x"));
    render(<AdminVerticalsPage />);
    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("um Enter grava uma vez; a recusa aparece no formulário e some ao digitar", async () => {
    const { ApiError } = await import("../../api/client.js");
    api.createVertical.mockRejectedValue(new ApiError(409, "já existe um item com este nome"));
    render(<AdminVerticalsPage />);
    const campo = await screen.findByLabelText("Nova subvertical");
    await userEvent.type(campo, "Municipal{Enter}");
    const aviso = await screen.findByText("Já existe um item com este nome");
    expect(api.createVertical).toHaveBeenCalledTimes(1);
    expect(campo.closest("form")).toContainElement(aviso);
    await userEvent.type(campo, "x");
    expect(screen.queryByText("Já existe um item com este nome")).not.toBeInTheDocument();
  });
});
