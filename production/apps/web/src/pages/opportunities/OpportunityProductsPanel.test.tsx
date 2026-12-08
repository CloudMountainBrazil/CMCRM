import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { ApiError } from "../../api/client.js";
import type { OpportunityProductDto } from "../../api/opportunity-products.js";
import type { ProposalDetailDto } from "../../api/proposals.js";

const { listOpportunityProductsMock, getApprovedBomMock, promoteOpportunityProductsMock } =
  vi.hoisted(() => ({
    listOpportunityProductsMock: vi.fn(),
    getApprovedBomMock: vi.fn(),
    promoteOpportunityProductsMock: vi.fn(),
  }));

vi.mock("../../api/opportunity-products.js", () => ({
  listOpportunityProducts: listOpportunityProductsMock,
  getApprovedBom: getApprovedBomMock,
  promoteOpportunityProducts: promoteOpportunityProductsMock,
  createOpportunityProduct: vi.fn(),
  updateOpportunityProduct: vi.fn(),
  removeOpportunityProduct: vi.fn(),
}));

const { OpportunityProductsPanel } = await import("./OpportunityProductsPanel.js");

function buildItem(overrides: Partial<OpportunityProductDto> = {}): OpportunityProductDto {
  return {
    id: "item-1",
    opportunityId: "opp-1",
    productId: "prod-1",
    productCode: "LIC-BASE",
    productName: "Licença Base",
    productStatus: "ativo",
    quantity: "1.00",
    estimatedPrice: "100.00",
    notes: null,
    promotedProposalId: null,
    promotedProposalVersion: null,
    promotedProposalStatus: null,
    promotedAt: null,
    createdByUserId: null,
    createdByUserName: null,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...overrides,
  };
}

function buildProposal(overrides: Partial<ProposalDetailDto> = {}): ProposalDetailDto {
  return {
    id: "proposal-aprovada-1",
    opportunityId: "opp-1",
    version: 3,
    status: "aceita",
    currency: "BRL",
    totalValue: "900.00",
    validUntil: null,
    conditions: null,
    responsibleUserId: null,
    responsibleUserName: null,
    createdByUserId: null,
    createdByUserName: null,
    sentAt: null,
    createdAt: "2026-09-10T12:00:00.000Z",
    updatedAt: "2026-09-10T12:00:00.000Z",
    itemCount: 1,
    origin: "presales",
    items: [
      {
        id: "proposal-item-1",
        productId: "prod-1",
        productName: "Licença Base",
        description: "Licença Base",
        quantity: "3.00",
        unitPrice: "300.00",
        discountPercent: "0.00",
        lineTotal: "900.00",
        discountApproved: false,
        externalCode: null,
      },
    ],
    presales: {
      demandRef: "DEM-1",
      presalesProposalId: "presales-proposal-1",
      presalesVersion: 2,
      presalesStatus: "approved",
      proposalType: "commercial",
      paymentTerms: null,
      deliveryTerms: null,
      link: null,
      approvedByName: "Equipe PreSales",
      approvedAt: "2026-09-10T12:00:00.000Z",
      approvalMaxDiscountPercent: null,
      documentFilename: null,
      documentMimeType: null,
      documentSizeBytes: null,
      documentSha256: null,
      documentUploadedAt: null,
      documentPendente: false,
      itemsMatched: 1,
      itemsUnmatched: 0,
      receivedAt: "2026-09-10T11:00:00.000Z",
    },
    ...overrides,
  };
}

/**
 * C5 (decisão do dono, 24/09/2026) — segunda seção da aba Produtos: o BOM da proposta aprovada
 * mais recente (D21), somente leitura, independente da seção de intenção (rascunho/histórico)
 * de cima. Mesmo padrão de mock hoisted de `OpportunityMessagingPanel.test.tsx`.
 */
describe("OpportunityProductsPanel — BOM aprovado (C5)", () => {
  beforeEach(() => {
    listOpportunityProductsMock.mockReset().mockResolvedValue([]);
    getApprovedBomMock.mockReset().mockResolvedValue({ proposal: null });
    promoteOpportunityProductsMock.mockReset();
  });

  it("estado 'sem proposta entregue' diz isso, não some", async () => {
    render(<OpportunityProductsPanel opportunityId="opp-1" />);
    await waitFor(() =>
      expect(screen.getByText("Nenhuma proposta entregue ainda")).toBeInTheDocument(),
    );
  });

  it("erro na busca do BOM aparece como erro — nunca como 'sem proposta entregue'", async () => {
    getApprovedBomMock.mockRejectedValue(new ApiError(500, "falhou"));
    render(<OpportunityProductsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getByText("falhou")).toBeInTheDocument());
    expect(screen.queryByText("Nenhuma proposta entregue ainda")).not.toBeInTheDocument();
  });

  it("com proposta aprovada mostra itens, total geral, versão e data de aprovação", async () => {
    getApprovedBomMock.mockResolvedValue({ proposal: buildProposal() });
    render(<OpportunityProductsPanel opportunityId="opp-1" />);

    const section = await screen.findByTestId("opportunity-products-approved-bom");
    expect(section).toHaveTextContent("Entregue pelo Pre-Sales — proposta v3, versão 2, em 10/09");
    expect(section).toHaveTextContent("Licença Base");
    expect(section).toHaveTextContent("Total geral");
    expect(section).toHaveTextContent("R$ 900,00");
    expect(section).toHaveTextContent("Somente leitura");
  });

  it("CRM-ENT: o BOM mostra o CÓDIGO do item e a moeda da proposta (não força R$)", async () => {
    const base = buildProposal();
    getApprovedBomMock.mockResolvedValue({
      proposal: {
        ...base,
        currency: "USD",
        totalValue: "900.00",
        items: [
          { ...base.items[0]!, externalCode: "LIC-BASE", unitPrice: "300.00", lineTotal: "900.00" },
        ],
      },
    });
    render(<OpportunityProductsPanel opportunityId="opp-1" />);
    const section = await screen.findByTestId("opportunity-products-approved-bom");
    expect(section).toHaveTextContent("LIC-BASE");
    expect(section.textContent).toMatch(/US\$\s300,00/u);
    expect(section.textContent).toMatch(/US\$\s900,00/u);
    expect(section.textContent).not.toMatch(/R\$/u);
  });

  it("casa a linha de intenção já promovida com o BOM aprovado pelo promotedProposalId", async () => {
    listOpportunityProductsMock.mockResolvedValue([
      buildItem({
        id: "item-promovido",
        promotedProposalId: "proposal-aprovada-1",
        promotedProposalVersion: 3,
      }),
    ]);
    getApprovedBomMock.mockResolvedValue({ proposal: buildProposal() });
    render(<OpportunityProductsPanel opportunityId="opp-1" />);

    await waitFor(() =>
      expect(screen.getByText("Nesta proposta aprovada (v3)")).toBeInTheDocument(),
    );
  });

  it("linha promovida para OUTRA proposta (não a aprovada mais recente) não é marcada como casada", async () => {
    listOpportunityProductsMock.mockResolvedValue([
      buildItem({
        id: "item-promovido-outra",
        promotedProposalId: "proposal-antiga-2",
        promotedProposalVersion: 2,
      }),
    ]);
    getApprovedBomMock.mockResolvedValue({ proposal: buildProposal() });
    render(<OpportunityProductsPanel opportunityId="opp-1" />);

    await waitFor(() => expect(screen.getByText("Virou Proposta v2")).toBeInTheDocument());
    expect(screen.queryByText(/Nesta proposta aprovada/)).not.toBeInTheDocument();
  });
});
