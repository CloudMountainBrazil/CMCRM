import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DedupCandidateDto, MergePreviewDto } from "../../api/dedup.js";

const {
  listCompanyDedupCandidatesMock,
  listPersonDedupCandidatesMock,
  getCompanyMergePreviewMock,
  getPersonMergePreviewMock,
  mergeCompaniesMock,
  mergePeopleMock,
  undoEntityMergeMock,
} = vi.hoisted(() => ({
  listCompanyDedupCandidatesMock: vi.fn(),
  listPersonDedupCandidatesMock: vi.fn(),
  getCompanyMergePreviewMock: vi.fn(),
  getPersonMergePreviewMock: vi.fn(),
  mergeCompaniesMock: vi.fn(),
  mergePeopleMock: vi.fn(),
  undoEntityMergeMock: vi.fn(),
}));

vi.mock("../../api/dedup.js", () => ({
  listCompanyDedupCandidates: listCompanyDedupCandidatesMock,
  listPersonDedupCandidates: listPersonDedupCandidatesMock,
  getCompanyMergePreview: getCompanyMergePreviewMock,
  getPersonMergePreview: getPersonMergePreviewMock,
  mergeCompanies: mergeCompaniesMock,
  mergePeople: mergePeopleMock,
  undoEntityMerge: undoEntityMergeMock,
  listRecentMerges: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../api/users-teams.js", () => ({
  listUsers: vi.fn().mockResolvedValue([{ id: "u-1", name: "Ana Vendedora" }]),
}));

const { DedupSection } = await import("./AdminDuplicatesPage.js");

function buildCandidate(overrides: Partial<DedupCandidateDto> = {}): DedupCandidateDto {
  return {
    a: { id: "company-1", name: "Empresa Azul Ltda" },
    b: { id: "company-2", name: "Empresa Azul LTDA" },
    reason: "nome_similar",
    score: 0.92,
    ...overrides,
  };
}

function buildPreview(overrides: Partial<MergePreviewDto> = {}): MergePreviewDto {
  return {
    rule: "Nome muito similar (similarity() pg_trgm >= 0.85).",
    fieldChanges: [
      { field: "email", winnerValue: null, loserValue: "contato@azul.test", willChange: true },
    ],
    refCounts: [{ table: "opportunities", column: "company_id", count: 2, sample: [] }],
    ...overrides,
  };
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): baseline de `DedupSection` (cc55, dentro de
 * `AdminDuplicatesPage.tsx`) ANTES de decompor em subcomponentes — cobre listagem de
 * candidatos, abertura do preview, troca de vencedor, confirmação do merge e desfazer.
 * Roda de novo, sem alterar nenhuma asserção, depois da decomposição. Testado direto contra
 * `DedupSection` (exportado só para isto, sem mudar comportamento) para não precisar montar
 * `AdminLayout`/`Tabs`/roteador.
 */
describe("DedupSection", () => {
  beforeEach(() => {
    listCompanyDedupCandidatesMock.mockReset().mockResolvedValue([buildCandidate()]);
    getCompanyMergePreviewMock.mockReset().mockResolvedValue(buildPreview());
    mergeCompaniesMock.mockReset();
    undoEntityMergeMock.mockReset();
  });

  it("carrega candidatos e mostra o motivo/similaridade", async () => {
    render(<DedupSection entityTable="companies" noun="empresa" />);

    await waitFor(() => expect(screen.getByText("Empresa Azul Ltda")).toBeInTheDocument());
    expect(screen.getByText("Empresa Azul LTDA")).toBeInTheDocument();
    expect(screen.getByText("Nome muito similar")).toBeInTheDocument();
    expect(screen.getByText("similaridade 92%")).toBeInTheDocument();
  });

  it("nenhum candidato mostra estado vazio com o texto do heurística", async () => {
    listCompanyDedupCandidatesMock.mockReset().mockResolvedValue([]);
    render(<DedupSection entityTable="companies" noun="empresa" />);

    await waitFor(() =>
      expect(screen.getByText("Nenhuma empresa duplicada encontrada")).toBeInTheDocument(),
    );
  });

  it("comparação mostra valores em português, nunca código ou identificador", async () => {
    listCompanyDedupCandidatesMock.mockResolvedValue([
      buildCandidate({
        a: {
          id: "company-1",
          name: "Empresa Azul Ltda",
          type: "prospect",
          owner_user_id: "u-1",
          is_strategic: false,
          legal_nature: null,
        },
      }),
    ]);
    const user = userEvent.setup();
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await user.click(await screen.findByRole("button", { name: "Comparar" }));
    expect(await screen.findByText("Prospecto")).toBeInTheDocument();
    expect(screen.getByText("Ana Vendedora")).toBeInTheDocument();
    expect(screen.getByText("Conta estratégica")).toBeInTheDocument();
    expect(screen.queryByText("Outro dado")).not.toBeInTheDocument();
    expect(screen.queryByText("u-1")).not.toBeInTheDocument();
  });

  it("comparar abre o preview com o vencedor/perdedor e os campos que vão mudar", async () => {
    const user = userEvent.setup();
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await waitFor(() => expect(screen.getByText("Empresa Azul Ltda")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Comparar" }));

    await waitFor(() =>
      expect(getCompanyMergePreviewMock).toHaveBeenCalledWith("company-1", "company-2"),
    );
    expect(screen.getByText("Este fica")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/similarity\(\) pg_trgm/)).toBeInTheDocument());
    expect(screen.getByText("E-mail")).toBeInTheDocument();
  });

  it("usar a perdedora como vencedora troca o par e busca um novo preview", async () => {
    const user = userEvent.setup();
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await waitFor(() => expect(screen.getByText("Empresa Azul Ltda")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Comparar" }));
    await waitFor(() =>
      expect(getCompanyMergePreviewMock).toHaveBeenCalledWith("company-1", "company-2"),
    );

    await user.click(screen.getByRole("button", { name: "Ficar com este" }));

    await waitFor(() =>
      expect(getCompanyMergePreviewMock).toHaveBeenCalledWith("company-2", "company-1"),
    );
  });

  it("confirmar merge chama a API, fecha o dialog e mostra o banner de desfazer", async () => {
    const user = userEvent.setup();
    mergeCompaniesMock.mockResolvedValue({ mergeId: "merge-1" });
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await waitFor(() => expect(screen.getByText("Empresa Azul Ltda")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Comparar" }));
    await waitFor(() => expect(screen.getByText(/similarity\(\) pg_trgm/)).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Confirmar mesclagem" }));

    await waitFor(() => expect(mergeCompaniesMock).toHaveBeenCalledWith("company-1", "company-2"));
    await waitFor(() => expect(screen.getByText(/foi mesclada em/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Desfazer" })).toBeInTheDocument();
  });

  it("desfazer chama undoEntityMerge e atualiza o banner", async () => {
    const user = userEvent.setup();
    mergeCompaniesMock.mockResolvedValue({ mergeId: "merge-1" });
    undoEntityMergeMock.mockResolvedValue({ ok: true });
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await waitFor(() => expect(screen.getByText("Empresa Azul Ltda")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Comparar" }));
    await waitFor(() => expect(screen.getByText(/similarity\(\) pg_trgm/)).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Confirmar mesclagem" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Desfazer" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(undoEntityMergeMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Desfazer mesclagem" }));

    await waitFor(() => expect(undoEntityMergeMock).toHaveBeenCalledWith("merge-1"));
    await waitFor(() => expect(screen.getByText(/Mesclagem desfeita/)).toBeInTheDocument());
  });
});
