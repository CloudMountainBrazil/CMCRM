import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../api/documents.js", () => ({
  listDocuments: vi.fn().mockResolvedValue([]),
  updateDocument: vi.fn(),
  uploadDocumentWithProgress: vi.fn(),
}));
vi.mock("../../api/companies.js", () => ({
  importCompaniesCsvWithProgress: vi.fn(),
  analyzeCnpj: vi.fn(),
}));
vi.mock("../../api/cnpj-enrichment.js", () => ({
  lookupCnpj: vi.fn(),
  extractCnpjFromDocument: vi.fn(),
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ organization: null, user: { role: "org_admin" } }),
  temCapacidade: () => true,
}));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));

import { DocumentsPanel } from "./DocumentsPanel.js";
import { CnpjEnrichmentField } from "../../shared/CnpjEnrichmentField.js";
import { ImportCompaniesDialog } from "../companies/ImportCompaniesDialog.js";

const TEXTO = "Limite de 300 páginas por documento";

describe("aviso de limite de páginas nos uploads que seguem para a IA", () => {
  it("aparece no upload de documentos (edital → embeddings/enriquecimento)", async () => {
    render(<DocumentsPanel opportunityId="o1" />);
    expect(await screen.findByText(new RegExp(TEXTO))).toBeInTheDocument();
  });

  it("aparece no upload do cartão CNPJ (OCR)", () => {
    render(
      <CnpjEnrichmentField
        id="cnpj"
        label="CNPJ"
        value=""
        onChange={vi.fn()}
        onEnriched={vi.fn()}
      />,
    );
    expect(screen.getByText(new RegExp(TEXTO))).toBeInTheDocument();
  });

  it("NÃO aparece no import de CSV, que não vai para a IA", async () => {
    render(<ImportCompaniesDialog onImported={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByTestId("import-companies-dropzone")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(TEXTO))).not.toBeInTheDocument();
  });
});
