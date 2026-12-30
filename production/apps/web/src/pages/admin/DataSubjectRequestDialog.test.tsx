import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RegisterDataSubjectRequestDialog } from "./DataSubjectRequestDialog.js";

const listPeople = vi.hoisted(() =>
  vi.fn().mockResolvedValue([{ id: "a1", name: "Carlota Fictícia", archivedAt: "2026-12-01" }]),
);
vi.mock("../../api/people.js", () => ({ listPeople }));
vi.mock("../../api/users-teams.js", () => ({ listUsers: vi.fn().mockResolvedValue([]) }));
vi.mock("../../api/privacy.js", () => ({ createDataSubjectRequest: vi.fn() }));

describe("busca do pedido de titular", () => {
  it("pede também as arquivadas e marca quem está arquivada", async () => {
    const user = userEvent.setup();
    render(<RegisterDataSubjectRequestDialog onDone={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Registrar pedido de titular" }));
    await user.type(screen.getByRole("textbox", { name: /Buscar pessoa/ }), "Carlota");
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    expect(listPeople).toHaveBeenCalledWith("Carlota", undefined, true);
    expect(await screen.findByText("Carlota Fictícia (arquivada)")).toBeInTheDocument();
  });
});
