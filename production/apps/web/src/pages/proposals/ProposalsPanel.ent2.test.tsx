import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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
const { ProposalItemsTable } = await import("./ProposalItemsTable.js");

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

const itemCom = {
  partNumber: "JL255A",
  manufacturer: "HPE Aruba",
  unit: "un",
  category: "Redes",
  specification: "24x 1GbE PoE+ ; 4x SFP",
  confidence: "0.9200",
  taxPercent: "27.65",
  taxes: { icms: 18, ipi: 5, pis_cofins: 9.25, iss: 2, st: true },
};

describe("CRM-ENT2 — campos opcionais da proposta entregue (aba Propostas e BOM)", () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue([proposta()]);
    getMock.mockReset();
    downloadMock.mockReset();
  });

  it("(a) com os campos: colunas, especificação expansível, impostos com detalhe, nota e cartão", async () => {
    const base = detalhe();
    getMock.mockResolvedValue(
      detalhe({
        items: [{ ...base.items[0]!, ...itemCom }],
        presales: {
          ...base.presales!,
          taxIncluded: true,
          deliveryDays: 45,
          commercialAssumptions: "Instalação em horário comercial.",
          exclusions: "Cabeamento estruturado.",
          bomSource: "pricing_sheet",
        },
      }),
    );
    render(<ProposalsPanel opportunityId="opp-1" />);
    const tabela = await screen.findByTestId("proposta-itens");
    for (const coluna of ["Part number", "Fabricante", "Un.", "Disciplina", "Impostos"]) {
      expect(within(tabela).getByRole("columnheader", { name: coluna })).toBeVisible();
    }
    const linha = within(tabela).getByTestId("proposta-item");
    expect(linha).toHaveTextContent("JL255A");
    expect(linha).toHaveTextContent("HPE Aruba");
    expect(linha).toHaveTextContent("Redes");
    const spec = within(linha).getByTestId("proposta-item-especificacao");
    expect(spec).toHaveTextContent("24x 1GbE PoE+ ; 4x SFP");
    expect(spec).not.toHaveAttribute("open");
    const imposto = within(linha).getByTestId("proposta-item-impostos");
    expect(imposto).toHaveTextContent("27,65%");
    // Escrito na tela: quem usa teclado ou toque não alcança dica de mouse (prova PAR-TELA-C).
    expect(imposto).toHaveTextContent(
      "ICMS 18% · IPI 5% · PIS/COFINS 9,25% · ISS 2% · com substituição tributária",
    );
    expect(imposto).not.toHaveAttribute("title");
    expect(screen.getByTestId("proposta-preco-com-impostos")).toHaveTextContent(
      "Preços com impostos",
    );
    const origem = screen.getByTestId("proposta-origem-presales");
    expect(origem).toHaveTextContent("Prazo de entrega: 45 dias");
    expect(screen.getByTestId("proposta-premissas")).toHaveTextContent(
      "Premissas: Instalação em horário comercial.",
    );
    expect(screen.getByTestId("proposta-exclusoes")).toHaveTextContent(
      "Exclusões: Cabeamento estruturado.",
    );
    // a confiança é do time interno: não aparece na tela
    expect(document.body.textContent).not.toMatch(/0[,.]92|92%|confian/iu);
  });

  it("(b) sem os campos (v1 de hoje): nenhuma coluna, nota ou linha nova — nada vazio", async () => {
    getMock.mockResolvedValue(detalhe());
    render(<ProposalsPanel opportunityId="opp-1" />);
    const tabela = await screen.findByTestId("proposta-itens");
    for (const coluna of ["Part number", "Fabricante", "Un.", "Disciplina", "Impostos"]) {
      expect(within(tabela).queryByRole("columnheader", { name: coluna })).not.toBeInTheDocument();
    }
    expect(within(tabela).queryByTestId("proposta-item-especificacao")).not.toBeInTheDocument();
    expect(screen.queryByTestId("proposta-preco-com-impostos")).not.toBeInTheDocument();
    expect(screen.queryByTestId("proposta-premissas")).not.toBeInTheDocument();
    expect(screen.queryByTestId("proposta-exclusoes")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Prazo de entrega/u);
    expect(tabela.querySelectorAll("th")).toHaveLength(6);
  });

  it("o BOM usa a mesma tabela: campo nulo de um item vira '—' e imposto 0 de verdade aparece como 0%", () => {
    const itens = [
      { ...detalhe().items[0]!, id: "i1", ...itemCom, taxPercent: "0.00", taxes: { icms: 0 } },
      { ...detalhe().items[0]!, id: "i2" },
    ];
    render(
      <ProposalItemsTable
        items={itens}
        currency="BRL"
        totalValue="3600"
        legenda="BOM"
        impostoIncluso={false}
      />,
    );
    const linhas = screen.getAllByTestId("proposta-item");
    expect(within(linhas[0]!).getByTestId("proposta-item-impostos")).toHaveTextContent("0%");
    expect(within(linhas[1]!).queryByTestId("proposta-item-impostos")).not.toBeInTheDocument();
    expect(linhas[1]).toHaveTextContent("—");
    // R2-07: não incluído se diz como é, e nunca como "com impostos"
    expect(screen.getByTestId("proposta-preco-com-impostos")).toHaveTextContent(
      "Preços sem impostos",
    );
  });

  it("R2-07: proposta sem preço diz 'sem preço' no total, e não zero", () => {
    render(<ProposalItemsTable items={[]} currency="BRL" totalValue="0" semPreco legenda="BOM" />);
    expect(screen.getByText("sem preço")).toBeInTheDocument();
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument();
  });

  it("R2-07: imposto não informado é dito, e é diferente de incluído e de não incluído", () => {
    render(
      <ProposalItemsTable
        items={detalhe().items}
        currency="BRL"
        totalValue="3600"
        legenda="BOM"
        impostoIncluso={null}
      />,
    );
    const nota = screen.getByTestId("proposta-preco-com-impostos");
    expect(nota).toHaveTextContent("Impostos não informados");
    expect(nota).not.toHaveTextContent(/Preços (com|sem) impostos/u);
  });
});

/** PAR-TELA-C: o valor do IPI que o CMPCP manda aparece junto do percentual; sem ele, só o %. */
describe("valor do IPI por item", () => {
  const item = (taxes: Record<string, unknown>) =>
    ({
      id: "i1",
      externalCode: "SW",
      description: "Switch",
      quantity: "4",
      unitPrice: "1",
      discountPercent: "0",
      lineTotal: "4",
      taxPercent: null,
      taxes,
    }) as never;
  const tabela = (taxes: Record<string, unknown>) =>
    render(
      <ProposalItemsTable
        items={[item(taxes)]}
        currency="BRL"
        totalValue="4"
        legenda="Itens"
        semPreco={false}
      />,
    );

  it("com o valor: percentual e valor escritos", () => {
    tabela({ ipi: 6.5, ipi_value: 320.99, st: false });
    const celula = screen.getByTestId("proposta-item-impostos");
    expect(celula.textContent?.replace(/\u00a0/g, " ")).toBe("IPI 6,5% (R$ 320,99) · sem ST");
  });
  it("proposta antiga, sem o valor: só o percentual, nada calculado", () => {
    tabela({ ipi: 6.5, st: false });
    const celula = screen.getByTestId("proposta-item-impostos");
    expect(celula).toHaveTextContent("IPI 6,5% · sem ST");
    expect(celula).not.toHaveTextContent("R$");
  });
});

describe("LOTE24: CBS e IBS na proposta", () => {
  const linha = { marca: "soma ao preco", cbs: 3338.27, ibs: 32.1, ibs_uf: 16.05, ibs_mun: 16.05 };
  const abrir = async (total: object | null, doItem: object | null) => {
    const base = detalhe();
    const comum = proposta({ ibsCbs: total, cbsValue: "3338.27", ibsValue: "32.10" } as never);
    listMock.mockResolvedValue([comum]);
    getMock.mockResolvedValue({
      ...base,
      ...comum,
      items: [{ ...base.items[0]!, ibsCbs: doItem }],
    });
    render(<ProposalsPanel opportunityId="opp-1" />);
    await screen.findByTestId("proposta-itens");
  };

  it("mostra total e linha, diz que já está no preço e não soma ao total", async () => {
    await abrir(linha, linha);
    const quadro = screen.getByTestId("proposta-cbs-ibs");
    expect(quadro).toHaveTextContent("3.338,27");
    expect(quadro).toHaveTextContent("estado");
    expect(quadro).toHaveTextContent("já estão incluídos no valor total");
    expect(screen.getByTestId("proposta-item-cbs-ibs")).toHaveTextContent("já incluídos no preço");
    expect(screen.queryByTestId("proposta-cbs-ibs-divergente")).not.toBeInTheDocument();
    expect(screen.getByTestId("proposta-itens")).toHaveTextContent("1.800,00");
  });

  it("informativo fica fora do total; soma que não fecha é avisada", async () => {
    await abrir(
      { marca: "informativo", cbs: 10, ibs: 1 },
      { marca: "informativo", cbs: 9, ibs: 1 },
    );
    expect(screen.getByTestId("proposta-cbs-ibs")).toHaveTextContent("não estão no valor total");
    expect(screen.getByTestId("proposta-cbs-ibs-divergente")).toHaveTextContent("não fecha");
  });

  it("proposta antiga: nenhum quadro, só os dois valores que já apareciam", async () => {
    await abrir(null, null);
    expect(screen.queryByTestId("proposta-cbs-ibs")).not.toBeInTheDocument();
    expect(screen.queryByTestId("proposta-item-cbs-ibs")).not.toBeInTheDocument();
    expect(screen.getByText("CBS:")).toBeInTheDocument();
  });
});
