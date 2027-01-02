import { describe, expect, it, vi, beforeAll } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { definirUsuarioDaSessao } from "../../shared/permissao.js";

/** Dono, 24/12/2026: contato criado em Pessoas escolhe a empresa na hora. */
const createPerson = vi.fn().mockResolvedValue({ id: "p1" });
vi.mock("../../api/people.js", () => ({ createPerson: (...a: unknown[]) => createPerson(...a) }));
vi.mock("../../api/companies.js", () => ({
  listCompanies: () => Promise.resolve([{ id: "c1", name: "Acme" }]),
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({ CustomFieldsCreateFields: () => null }));

const { CreatePersonDialog } = await import("./CreatePersonDialog.js");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("Nova pessoa — empresa", () => {
  it("escolhe a empresa e ela vai no cadastro; nome só digitado não passa", async () => {
    definirUsuarioDaSessao({ role: "member", capabilities: ["business.write"] } as never);
    render(<CreatePersonDialog onCreated={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Pessoa" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Bia" } });
    const empresa = screen.getByLabelText("Empresa (opcional)");

    fireEvent.change(empresa, { target: { value: "Ac" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar pessoa" }));
    expect(await screen.findByText("Escolha a empresa na lista ou apague o campo.")).toBeTruthy();
    expect(createPerson).not.toHaveBeenCalled();

    fireEvent.focus(empresa);
    fireEvent.click(await screen.findByRole("button", { name: "Acme" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar pessoa" }));
    await waitFor(() =>
      expect(createPerson).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: "c1" }),
        expect.any(String),
      ),
    );
  });
});
