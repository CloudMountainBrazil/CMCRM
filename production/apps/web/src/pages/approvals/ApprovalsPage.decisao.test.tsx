import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ApprovalDto } from "../../api/approvals.js";

const api = vi.hoisted(() => ({ lista: vi.fn(), decidir: vi.fn() }));

vi.mock("../../api/approvals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/approvals.js")>();
  return { ...actual, listApprovals: api.lista, decideApprovalItem: api.decidir };
});
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useShellData: () => ({
      user: { id: "u-1", role: "org_admin", capabilities: ["approvals.decide"] },
    }),
  };
});

const { ApprovalsPage } = await import("./ApprovalsPage.js");

function pedido(id: string, cliente: string, decidido: boolean): ApprovalDto {
  return {
    id,
    category: "comerciais",
    subject: "Desconto acima do limite — Proposta v1",
    requestedByUserId: "u-9",
    requestedByUserName: "Vendedor",
    relatedOpportunityId: "o-1",
    relatedProposalId: "p-1",
    relatedCompanyId: null,
    companyName: cliente,
    opportunityName: "Telemetria",
    evidence: null,
    status: decidido ? "aprovada" : "pendente",
    createdAt: "2026-12-07T12:00:00.000Z",
    updatedAt: "2026-12-07T12:00:00.000Z",
    items: [
      {
        id: `item-${id}`,
        proposalItemId: "pi",
        label: "Licença",
        status: decidido ? "aprovado" : "pendente",
        decidedByUserId: decidido ? "u-1" : null,
        decidedByUserName: decidido ? "Ana" : null,
        decidedAt: decidido ? "2026-12-08T12:00:00.000Z" : null,
        payload: null,
        decisionJustification: decidido ? "dentro da margem" : null,
      },
    ],
  };
}

const posicao = (texto: RegExp) => document.body.textContent!.search(texto);

describe("Aprovações: decidir sem perder o resultado de vista", () => {
  it("pendentes vêm antes; o decidido fica à vista, com confirmação, autor e justificativa", async () => {
    api.lista.mockResolvedValue([pedido("a", "Alfa", true), pedido("b", "Beta", false)]);
    api.decidir.mockResolvedValue({});
    const user = userEvent.setup();
    render(<ApprovalsPage />);
    await screen.findByText("Beta · Telemetria");
    expect(posicao(/Beta · /)).toBeLessThan(posicao(/Alfa · /));
    expect(screen.getByText(/ao menos 3 caracteres/)).toBeTruthy();
    expect(screen.getByText(/por Ana .*dentro da margem/)).toBeTruthy();

    api.lista.mockResolvedValue([pedido("a", "Alfa", true), pedido("b", "Beta", true)]);
    await user.type(screen.getByRole("textbox"), "ok aprovado");
    await user.click(screen.getByRole("button", { name: "Aprovar" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Sua aprovação foi registrada."),
    );
    expect(posicao(/Beta · /)).toBeGreaterThan(-1);
  });
});
