import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CreateOpportunityDialog } from "./CreateOpportunityDialog.js";
import { createOpportunity } from "../../api/opportunities.js";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import type { ShellData } from "../../shell/useSession.js";

vi.mock("../../api/opportunities.js", async (original) => ({
  ...(await original<typeof import("../../api/opportunities.js")>()),
  createOpportunity: vi.fn().mockResolvedValue({ id: "opp-1" }),
}));
vi.mock("../../api/companies.js", async (original) => ({
  ...(await original<typeof import("../../api/companies.js")>()),
  listCompanies: vi.fn().mockResolvedValue([{ id: "emp-1", name: "Empresa Um" }]),
}));
vi.mock("../../api/client.js", async (original) => ({
  ...(await original<typeof import("../../api/client.js")>()),
  apiGet: vi.fn().mockResolvedValue([]),
}));

const SHELL = {
  user: { id: "u1", role: "org_admin", capabilities: ["business.write"] },
} as unknown as ShellData;

async function preencher(valor: string) {
  const user = userEvent.setup();
  render(
    <ShellDataContext.Provider value={SHELL}>
      <CreateOpportunityDialog aberto aoMudarAbertura={() => {}} onCreated={() => {}} />
    </ShellDataContext.Provider>,
  );
  await user.type(screen.getByRole("textbox", { name: "Nome" }), "Negócio");
  await user.type(screen.getByRole("textbox", { name: "Empresa" }), "Emp");
  await user.click(await screen.findByText("Empresa Um"));
  await user.type(screen.getByRole("textbox", { name: "Valor (opcional)" }), valor);
  await user.click(screen.getByRole("button", { name: "Criar oportunidade" }));
}

describe("CreateOpportunityDialog — campo Valor", { timeout: 40_000 }, () => {
  it("grava 1.234,56 como 1234.56", async () => {
    await preencher("1.234,56");
    await vi.waitFor(() =>
      expect(createOpportunity).toHaveBeenCalledWith(
        expect.objectContaining({ value: 1234.56 }),
        expect.any(String),
      ),
    );
  });

  it("recusa o que não é número, sem gravar", async () => {
    vi.mocked(createOpportunity).mockClear();
    await preencher("doze mil");
    expect(await screen.findByText(/Valor inválido/)).toBeTruthy();
    expect(createOpportunity).not.toHaveBeenCalled();
  });
});
