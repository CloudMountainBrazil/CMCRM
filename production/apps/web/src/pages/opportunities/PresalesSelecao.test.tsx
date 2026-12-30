import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PresalesPanel } from "./PresalesPanel.js";
import * as presales from "../../api/presales.js";

// O custo máximo é pedido ao montar o botão; aqui o CMSaaS o informa.
vi.mock("../../api/ai.js", () => ({
  getCustoDeIa: vi.fn(async () => ({ disponivel: true, mensagem: "Pode custar até US$ 0,01." })),
}));
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<object>()),
  useShellData: () => ({ user: { role: "org_admin", capabilities: [] } }),
}));
vi.mock("../../api/verticals.js", () => ({
  listVerticals: vi.fn(async () => [
    { id: "v1", name: "Varejo", isActive: true, sortOrder: 0, used: false, subverticals: [] },
  ]),
}));
vi.mock("../../api/proposals.js", () => ({ listProposalsByOpportunity: vi.fn(async () => []) }));
vi.mock("./usePresalesLiveUpdates.js", () => ({ usePresalesLiveUpdates: vi.fn() }));
vi.mock("../../api/presales.js", async (original) => ({
  ...(await original<object>()),
  getPresalesStatus: vi.fn(async () => ({ hasKey: true, integrado: true })),
  listPresalesDemands: vi.fn(async () => []),
  getPresalesResponseTimes: vi.fn(async () => null),
  draftPresalesSheet: vi.fn(),
  createPresalesDemand: vi.fn(async () => ({})),
}));

const doc = (id: string) => ({
  id,
  fileName: `${id}.pdf`,
  mimeType: "application/pdf",
  sizeBytes: 10,
  sha256: `${id}-hash`,
  status: "processado",
  extractedChars: 0,
  enviavel: true,
  motivo: null,
});

describe("envio ao CMPCP: escolha dos arquivos e dados comerciais", () => {
  it("nada vem marcado; vai só o marcado, com o hash visto; os sete campos aparecem", async () => {
    vi.mocked(presales.draftPresalesSheet).mockResolvedValue({
      sheet: {
        title: "Projeto",
        vertical: "Varejo",
        description: "Escopo",
        deadline: "2030-01-01",
        proposal_validity_date: "2030-02-01",
        output_language: "Portuguese",
        proposal_language: "Portuguese",
        ai_orientation_mode: "Vendor-neutral",
        procurement_modality: "Privado",
      },
      documentos: [doc("a"), doc("b")],
      caracteresLidos: 0,
      comercial: {
        value: 0,
        currency: "BRL",
        probability: null,
        expectedCloseDate: null,
        risks: [],
        stage: "Proposta",
        origin: null,
      },
    } as unknown as presales.RascunhoDaFichaDto);
    render(<PresalesPanel opportunityId="o1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Enviar para o CMPCP/ }));
    const caixas = await screen.findAllByRole("checkbox", { name: /\.pdf/ });
    expect(caixas.map((c) => (c as HTMLInputElement).checked)).toEqual([false, false]);
    for (const rotulo of [
      "Valor",
      "Margem informada",
      "Probabilidade",
      "Previsão",
      "Riscos",
      "Etapa",
      "Origem",
    ]) {
      expect(screen.getByText(`${rotulo}:`)).toBeInTheDocument();
    }
    expect(screen.getByText(/R\$\s0,00/)).toBeInTheDocument();
    expect(screen.getByText("não informada")).toBeInTheDocument();
    fireEvent.click(caixas[1]!);
    const botoes = screen.getAllByRole("button", { name: "Enviar para o CMPCP" });
    fireEvent.click(botoes[botoes.length - 1]!);
    await waitFor(() => expect(presales.createPresalesDemand).toHaveBeenCalled());
    expect(vi.mocked(presales.createPresalesDemand).mock.calls[0]![1]).toMatchObject({
      documentIds: ["b"],
      documentHashes: { b: "b-hash" },
      clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      baseSequence: 0,
    });
  });

  it("a IA só lê os marcados; sem arquivo, o envio pede confirmação clara", async () => {
    vi.mocked(presales.createPresalesDemand).mockClear();
    vi.mocked(presales.draftPresalesSheet).mockClear();
    render(<PresalesPanel opportunityId="o1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Enviar para o CMPCP/ }));
    const caixas = await screen.findAllByRole("checkbox", { name: /\.pdf/ });
    expect(vi.mocked(presales.draftPresalesSheet).mock.calls[0]).toEqual(["o1"]);
    const ler = screen.getByRole("button", { name: "Preencher a ficha com IA" });
    expect(ler).toBeDisabled();
    fireEvent.click(caixas[0]!);
    fireEvent.click(ler);
    await waitFor(() => expect(presales.draftPresalesSheet).toHaveBeenLastCalledWith("o1", ["a"]));
    fireEvent.click(caixas[0]!);
    const botoes = screen.getAllByRole("button", { name: "Enviar para o CMPCP" });
    fireEvent.click(botoes[botoes.length - 1]!);
    expect(screen.getByRole("alert")).toHaveTextContent("Nenhum arquivo marcado");
    expect(presales.createPresalesDemand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar: enviar só a ficha" }));
    await waitFor(() => expect(presales.createPresalesDemand).toHaveBeenCalled());
    expect(vi.mocked(presales.createPresalesDemand).mock.calls[0]![1]).toMatchObject({
      documentIds: [],
    });
  });
});
