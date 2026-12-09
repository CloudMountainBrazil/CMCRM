import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const base = vi.hoisted(() => ({
  declaredMimeType: "application/pdf",
  detectedMimeType: "application/pdf",
  sizeBytes: "2048",
  checksumSha256: null,
  scanVerdict: null,
  numChunks: 41,
  embeddedChunks: 41,
  totalEmbeddingCostUsd: "0.01",
  companyId: null,
  companyName: null,
  opportunityId: "o1",
  opportunityName: "Edital",
  uploadedByUserId: null,
  uploadedByUserName: null,
  createdAt: "2026-12-09T10:00:00Z",
  updatedAt: "2026-12-09T10:00:00Z",
  archivedAt: null,
}));

vi.mock("../../api/documents.js", () => ({
  listDocuments: vi.fn().mockResolvedValue([
    {
      ...base,
      id: "d1",
      fileName: "pronto.pdf",
      status: "processado",
      numPages: 12,
      errorMessage: null,
    },
    {
      ...base,
      id: "d2",
      fileName: "andando.pdf",
      status: "processando",
      numPages: null,
      errorMessage: null,
    },
    {
      ...base,
      id: "d3",
      fileName: "quebrou.pdf",
      status: "falha",
      numPages: null,
      errorMessage: "embeddings: provider timeout (chunk 3)",
    },
  ]),
  updateDocument: vi.fn(),
  uploadDocumentWithProgress: vi.fn(),
}));
vi.mock("../../api/proposals.js", () => ({
  listProposalsByOpportunity: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ organization: null, user: { role: "org_admin" } }),
  temCapacidade: () => true,
}));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));

import { DocumentsPanel } from "./DocumentsPanel.js";

describe("aba Documentos — texto de quem vende, sem jargão técnico", () => {
  it("mostra pronto, processando e falha em português e nunca embedding/trecho/chunk", async () => {
    const { container } = render(<DocumentsPanel opportunityId="o1" />);
    expect(
      await screen.findByText(/Documento pronto para o Copiloto · 12 página\(s\) lida\(s\)/),
    ).toBeInTheDocument();
    expect(screen.getByText("Processando o documento…")).toBeInTheDocument();
    expect(screen.getByText(/Não foi possível preparar o documento/)).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(/embedding|trecho|chunk|vetor/i);
  });
});
