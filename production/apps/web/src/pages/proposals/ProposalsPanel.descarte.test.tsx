import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProposalListItemDto } from "../../api/proposals.js";

const { listMock, discardMock, podeMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  discardMock: vi.fn(),
  podeMock: vi.fn(),
}));

vi.mock("../../api/proposals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/proposals.js")>();
  return {
    ...actual,
    listProposalsByOpportunity: listMock,
    getProposal: vi.fn(() => new Promise(() => {})),
    discardProposal: discardMock,
    updateProposal: vi.fn(),
  };
});
vi.mock("../../api/approvals.js", () => ({ submitProposalForApproval: vi.fn() }));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));
vi.mock("../../shared/permissao.js", () => ({ usePodeEscrever: () => podeMock() }));
vi.mock("./CreateProposalDialog.js", () => ({ CreateProposalDialog: () => null }));

const { ProposalsPanel } = await import("./ProposalsPanel.js");

function proposta(over: Partial<ProposalListItemDto> = {}): ProposalListItemDto {
  return {
    id: "prop-local",
    opportunityId: "opp-1",
    version: 1,
    status: "rascunho",
    currency: "BRL",
    totalValue: "200.00",
    validUntil: null,
    conditions: null,
    responsibleUserId: null,
    responsibleUserName: null,
    createdByUserId: null,
    createdByUserName: null,
    sentAt: null,
    createdAt: "2026-12-10T12:00:00.000Z",
    updatedAt: "2026-12-10T12:00:00.000Z",
    itemCount: 2,
    origin: "crm",
    ...over,
  };
}

/** CRM-L10: a proposta local (a que "Promover a Proposta" cria) tem como ser descartada. */
describe("CRM-L10 — descartar a proposta local na aba Propostas", () => {
  beforeEach(() => {
    podeMock.mockReset().mockReturnValue(true);
    discardMock.mockReset().mockResolvedValue({});
    listMock.mockReset().mockResolvedValue([proposta()]);
  });

  it("rascunho local: pede confirmação e só então descarta pela API", async () => {
    const onSummaryChanged = vi.fn();
    render(<ProposalsPanel opportunityId="opp-1" onSummaryChanged={onSummaryChanged} />);
    await userEvent.click(await screen.findByRole("button", { name: "Descartar esta versão" }));
    expect(discardMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Os itens voltam ao rascunho/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Confirmar descarte" }));
    await waitFor(() => expect(discardMock).toHaveBeenCalledWith("prop-local"));
    await waitFor(() => expect(onSummaryChanged).toHaveBeenCalled());
  });

  it("cancelar a confirmação não descarta", async () => {
    render(<ProposalsPanel opportunityId="opp-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Descartar esta versão" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(discardMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Descartar esta versão" })).toBeVisible();
  });

  it("quem só lê, a proposta enviada, a do Pre-Sales e a já descartada não têm o botão", async () => {
    podeMock.mockReturnValue(false);
    const { unmount } = render(<ProposalsPanel opportunityId="opp-1" />);
    await screen.findByText(/Proposta/);
    expect(screen.queryByRole("button", { name: "Descartar esta versão" })).toBeNull();
    unmount();

    podeMock.mockReturnValue(true);
    for (const outra of [
      proposta({ status: "enviada" }),
      proposta({ origin: "presales" }),
      proposta({ presalesDiscardedAt: "2026-12-10T13:00:00.000Z" }),
    ]) {
      listMock.mockResolvedValue([outra]);
      const r = render(<ProposalsPanel opportunityId="opp-1" />);
      await screen.findByText(/Proposta/);
      expect(screen.queryByRole("button", { name: "Descartar esta versão" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Marcar como enviada" })).toBeNull();
      r.unmount();
    }
  });

  it("a descartada localmente diz 'Descartada', não 'Descartado no Pre-Sales'", async () => {
    listMock.mockResolvedValue([proposta({ presalesDiscardedAt: "2026-12-10T13:00:00.000Z" })]);
    render(<ProposalsPanel opportunityId="opp-1" />);
    expect(await screen.findByText("Descartada")).toBeVisible();
    expect(screen.queryByText("Descartado no Pre-Sales")).toBeNull();
  });
});
