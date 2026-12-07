import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ApprovalDto } from "../../api/approvals.js";

const { listApprovalsMock } = vi.hoisted(() => ({ listApprovalsMock: vi.fn() }));

vi.mock("../../api/approvals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/approvals.js")>();
  return { ...actual, listApprovals: listApprovalsMock, decideApprovalItem: vi.fn() };
});

vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useShellData: () => ({
      user: { id: "u-1", role: "member", capabilities: ["approvals.decide"] },
    }),
  };
});

const { ApprovalsPage } = await import("./ApprovalsPage.js");

function aprovacao(item: {
  viewerCanApprove: boolean | null;
  viewerCanReject: boolean | null;
}): ApprovalDto {
  return {
    id: "ap-1",
    category: "comerciais",
    subject: "Desconto acima do limite — Proposta v1",
    requestedByUserId: "u-9",
    requestedByUserName: "Vendedor",
    relatedOpportunityId: null,
    relatedProposalId: "pr-1",
    relatedCompanyId: null,
    evidence: null,
    status: "pendente",
    createdAt: "2026-12-07T12:00:00.000Z",
    updatedAt: "2026-12-07T12:00:00.000Z",
    deciderLabel: "Ana Gestora",
    items: [
      {
        id: "it-1",
        proposalItemId: "pi-1",
        label: "Item 1",
        status: "pendente",
        decidedByUserId: null,
        decidedAt: null,
        payload: null,
        decisionJustification: null,
        ...item,
      },
    ],
  };
}

/**
 * CRM-NEG D2 (HML58, D6): o Diretor que não é gestor direto via Aprovar/Rejeitar ATIVOS e levava
 * 403. Agora o botão só aparece a quem o servidor deixa decidir; os demais leem o estado.
 */
describe("ApprovalsPage — CRM-NEG D2 (alçada)", () => {
  it("sem alçada: nenhum botão de decidir e o estado aparece em leitura", async () => {
    listApprovalsMock.mockResolvedValue([
      aprovacao({ viewerCanApprove: false, viewerCanReject: false }),
    ]);
    render(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByText("Aguardando decisão de Ana Gestora")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rejeitar" })).toBeNull();
  });

  it("com alçada: Aprovar e Rejeitar aparecem", async () => {
    listApprovalsMock.mockResolvedValue([
      aprovacao({ viewerCanApprove: true, viewerCanReject: true }),
    ]);
    render(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Aprovar" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Rejeitar" })).toBeTruthy();
  });

  it("gestor fora da faixa: só rejeita (a exceção de 30-50% é do administrador)", async () => {
    listApprovalsMock.mockResolvedValue([
      aprovacao({ viewerCanApprove: false, viewerCanReject: true }),
    ]);
    render(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Rejeitar" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
  });
});
