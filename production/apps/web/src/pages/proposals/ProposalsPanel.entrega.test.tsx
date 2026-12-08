import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProposalDetailDto, ProposalListItemDto } from "../../api/proposals.js";

const { listMock, getMock, downloadMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  getMock: vi.fn(),
  downloadMock: vi.fn(),
}));

vi.mock("../../api/proposals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/proposals.js")>();
  return {
    ...actual,
    listProposalsByOpportunity: listMock,
    getProposal: getMock,
    downloadProposalDocument: downloadMock,
    updateProposal: vi.fn(),
  };
});
vi.mock("../../api/approvals.js", () => ({ submitProposalForApproval: vi.fn() }));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));
vi.mock("./CreateProposalDialog.js", () => ({ CreateProposalDialog: () => null }));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ organization: null, user: { role: "org_admin" } }),
  temCapacidade: () => true,
}));
vi.mock("../../api/documents.js", () => ({
  listDocuments: vi.fn().mockResolvedValue([]),
  updateDocument: vi.fn(),
  uploadDocumentWithProgress: vi.fn(),
}));

const { ProposalsPanel } = await import("./ProposalsPanel.js");
const { DocumentsPanel } = await import("../documents/DocumentsPanel.js");

function proposta(over: Partial<ProposalListItemDto> = {}): ProposalListItemDto {
  return {
    id: "prop-1",
    opportunityId: "opp-1",
    version: 1,
    status: "enviada",
    currency: "USD",
    totalValue: "1800.00",
    validUntil: "2027-01-31",
    conditions: "Pagamento: 30 dias\n\nEntrega: 10 dias",
    responsibleUserId: null,
    responsibleUserName: null,
    createdByUserId: null,
    createdByUserName: null,
    sentAt: null,
    createdAt: "2026-12-07T12:00:00.000Z",
    updatedAt: "2026-12-07T12:00:00.000Z",
    itemCount: 1,
    origin: "presales",
    documentFilename: "proposta-v1.pdf",
    documentSizeBytes: "2048",
    documentReceivedAt: "2026-12-07T12:00:00.000Z",
    ...over,
  };
}

function detalhe(over: Partial<ProposalDetailDto> = {}): ProposalDetailDto {
  return {
    ...proposta(),
    items: [
      {
        id: "it-1",
        productId: null,
        productName: null,
        description: "Licença anual",
        quantity: "3.000",
        unitPrice: "700.00",
        discountPercent: "14.29",
        lineTotal: "1800.00",
        discountApproved: false,
        externalCode: "LIC-ANUAL",
      },
    ],
    presales: {
      demandRef: "dem-1",
      presalesProposalId: "pp-1",
      presalesVersion: 1,
      presalesStatus: "sent",
      proposalType: "commercial",
      paymentTerms: "30 dias",
      deliveryTerms: "10 dias",
      link: null,
      approvedByName: "Marina Alves",
      approvedAt: "2026-12-06T12:00:00.000Z",
      approvalMaxDiscountPercent: 15,
      approvals: [
        {
          step: 1,
          stepsTotal: 2,
          approvedByName: "Carlos Comercial",
          approvedAt: "2026-12-05T12:00:00.000Z",
        },
        {
          step: 2,
          stepsTotal: 2,
          approvedByName: "Marina Alves",
          approvedAt: "2026-12-06T12:00:00.000Z",
        },
      ],
      documentFilename: "proposta-v1.pdf",
      documentMimeType: "application/pdf",
      documentSizeBytes: 2048,
      documentSha256: "a".repeat(64),
      documentUploadedAt: "2026-12-07T12:00:00.000Z",
      documentPendente: false,
      itemsMatched: 0,
      itemsUnmatched: 1,
      receivedAt: "2026-12-07T12:00:00.000Z",
    },
    ...over,
  };
}

describe("CRM-ENT — a proposta entregue pelo Pre-Sales na aba Propostas", () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue([proposta()]);
    getMock.mockReset().mockResolvedValue(detalhe());
    downloadMock
      .mockReset()
      .mockResolvedValue({ blob: new Blob(["%PDF"]), fileName: "proposta-v1.pdf" });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
  });

  it("(b) status 'sent' aparece 'Entregue pelo Pre-Sales' e nunca 'enviada ao cliente'", async () => {
    render(<ProposalsPanel opportunityId="opp-1" />);
    expect(await screen.findByText("Entregue pelo Pre-Sales", { selector: "span" })).toBeVisible();
    await screen.findByTestId("proposta-origem-presales");
    expect(document.body.textContent).not.toMatch(/enviada ao cliente/i);
    expect(screen.queryByText("Enviada")).not.toBeInTheDocument();
  });

  it("CRM-DISC: versão descartada no Pre-Sales leva a etiqueta; a vigente não", async () => {
    listMock.mockResolvedValue([
      proposta({ id: "prop-2", version: 2, presalesDiscardedAt: "2026-12-07T13:00:00.000Z" }),
      proposta({ id: "prop-1", version: 1 }),
    ]);
    render(<ProposalsPanel opportunityId="opp-1" />);
    const etiquetas = await screen.findAllByText("Descartado no Pre-Sales");
    expect(etiquetas).toHaveLength(1);
  });

  it("(d) a tabela de itens (1 item) traz código, quantidade, preço unitário, desconto e total na moeda certa", async () => {
    render(<ProposalsPanel opportunityId="opp-1" />);
    const tabela = await screen.findByTestId("proposta-itens");
    const linha = within(tabela).getByTestId("proposta-item");
    expect(linha).toHaveTextContent("LIC-ANUAL");
    expect(linha).toHaveTextContent("Licença anual");
    expect(linha).toHaveTextContent("3");
    expect(linha.textContent).toMatch(/US\$\s700,00/u);
    expect(linha).toHaveTextContent("14,29%");
    expect(linha.textContent).toMatch(/US\$\s1\.800,00/u);
    // a moeda não é forçada para R$
    expect(document.body.textContent).not.toMatch(/R\$/u);
  });

  it("(d) condições de pagamento e de entrega aparecem UMA vez; tipo, validade e aprovação de TODAS as etapas", async () => {
    render(<ProposalsPanel opportunityId="opp-1" />);
    const origem = await screen.findByTestId("proposta-origem-presales");
    expect(document.body.textContent?.match(/Pagamento:/g)).toHaveLength(1);
    expect(document.body.textContent?.match(/Entrega:/g)).toHaveLength(1);
    expect(origem).toHaveTextContent("Tipo da proposta: comercial");
    expect(document.body.textContent).toMatch(/válida até 31\/01\/2027/);
    const etapas = within(screen.getByTestId("proposta-etapas-aprovadas"));
    expect(etapas.getByText(/Etapa 1 de 2 aprovada por Carlos Comercial/)).toBeVisible();
    expect(etapas.getByText(/Etapa 2 de 2 aprovada por Marina Alves/)).toBeVisible();
    expect(origem).toHaveTextContent("Aprovação final por Marina Alves");
  });

  it("(d) qualquer número de itens vira linhas da tabela", async () => {
    const itens = Array.from({ length: 5 }, (_, i) => ({
      ...detalhe().items[0]!,
      id: `it-${i}`,
      externalCode: `COD-${i}`,
    }));
    getMock.mockResolvedValue(detalhe({ items: itens }));
    render(<ProposalsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getAllByTestId("proposta-item")).toHaveLength(5));
  });

  it("(c) o botão 'Baixar proposta (PDF)' está no cartão, sem abrir 'Ver origem e composição'", async () => {
    render(<ProposalsPanel opportunityId="opp-1" />);
    const botao = await screen.findByRole("button", { name: "Baixar proposta (PDF)" });
    await userEvent.setup().click(botao);
    await waitFor(() => expect(downloadMock).toHaveBeenCalledWith("prop-1"));
  });

  it("(c) a entrada na aba Documentos baixa pelo MESMO caminho (mesma proposta)", async () => {
    listMock.mockResolvedValue([
      proposta(),
      proposta({ id: "prop-crm", origin: "crm", documentFilename: null }),
    ]);
    render(<DocumentsPanel opportunityId="opp-1" />);
    const linha = await screen.findByTestId("document-row-proposta");
    expect(linha).toHaveTextContent("proposta-v1.pdf");
    expect(linha).toHaveTextContent("somente leitura");
    expect(screen.getAllByTestId("document-row-proposta")).toHaveLength(1);
    await userEvent.setup().click(within(linha).getByRole("button", { name: "Baixar" }));
    await waitFor(() => expect(downloadMock).toHaveBeenCalledWith("prop-1"));
    // só leitura: sem "Arquivar" na entrada da proposta
    expect(within(linha).queryByRole("button", { name: "Arquivar" })).not.toBeInTheDocument();
  });

  it("a proposta do CRM continua 'Enviada' (o rótulo novo é só do Pre-Sales)", async () => {
    listMock.mockResolvedValue([proposta({ origin: "crm", documentFilename: null })]);
    render(<ProposalsPanel opportunityId="opp-1" />);
    expect(await screen.findByText("Enviada", { selector: "span" })).toBeVisible();
  });

  it("(f) refreshKey novo recarrega a lista (entrega ao vivo)", async () => {
    const { rerender } = render(<ProposalsPanel opportunityId="opp-1" refreshKey={0} />);
    await screen.findByTestId("proposta-itens");
    const antes = listMock.mock.calls.length;
    rerender(<ProposalsPanel opportunityId="opp-1" refreshKey={1} />);
    await waitFor(() => expect(listMock.mock.calls.length).toBeGreaterThan(antes));
  });
});
