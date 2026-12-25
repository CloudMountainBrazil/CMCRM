import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ApprovalDto } from "../../api/approvals.js";

const { listApprovalsMock, sessao } = vi.hoisted(() => ({
  listApprovalsMock: vi.fn(),
  sessao: { capabilities: [] as string[] },
}));

vi.mock("../../api/approvals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/approvals.js")>();
  return { ...actual, listApprovals: listApprovalsMock, decideApprovalItem: vi.fn() };
});

vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useShellData: () => ({
      user: { id: "u-1", role: "member", capabilities: sessao.capabilities },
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
 * CRM-FINAL1 D1 (HML63): o SOLICITANTE (Executivo, sem `approvals.decide`) via "Seu perfil de acesso
 * não decide aprovações" no lugar do estado. Agora lê o estado e quem decide.
 */
describe("ApprovalsPage — CRM-FINAL1 D1 (solicitante)", () => {
  it("sem capacidade de decidir, com decisor conhecido: 'Aguardando decisão de <aprovador>'", async () => {
    listApprovalsMock.mockResolvedValue([
      aprovacao({ viewerCanApprove: false, viewerCanReject: false }),
    ]);
    render(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByText("Aguardando decisão de Ana Gestora")).toBeTruthy());
    expect(screen.queryByText(/não decide aprovações/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
  });

  it("sem decisor para mostrar, a mensagem de perfil continua", async () => {
    const a = aprovacao({ viewerCanApprove: null, viewerCanReject: null });
    listApprovalsMock.mockResolvedValue([{ ...a, deciderLabel: null }]);
    render(<ApprovalsPage />);
    await waitFor(() =>
      expect(screen.getAllByText(/não decide aprovações/).length).toBeGreaterThan(0),
    );
  });
});

describe("ApprovalsPage — quem pediu não decide", () => {
  it("mesmo com capacidade e alçada, Aprovar e Rejeitar nascem travados, com o motivo", async () => {
    sessao.capabilities = ["approvals.decide"];
    const a = aprovacao({ viewerCanApprove: true, viewerCanReject: true });
    listApprovalsMock.mockResolvedValue([{ ...a, viewerIsRequester: true }]);
    render(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByText(/Foi você quem pediu/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Aprovar" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Rejeitar" })).toHaveProperty("disabled", true);
    sessao.capabilities = [];
  });
});
