import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyDetailDto } from "../../api/companies.js";

const { getCompanyMock, listPeopleMock, enrichmentCardMontagens } = vi.hoisted(() => ({
  getCompanyMock: vi.fn(),
  listPeopleMock: vi.fn(),
  enrichmentCardMontagens: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ companyId: "c1" }),
}));
vi.mock("../../api/companies.js", () => ({ getCompany: getCompanyMock, updateCompany: vi.fn() }));
vi.mock("../../api/audit.js", () => ({ listAuditLog: () => Promise.resolve({ items: [] }) }));
vi.mock("../../api/communications.js", () => ({ listCommunications: () => Promise.resolve([]) }));
vi.mock("../../api/opportunities.js", () => ({ listOpportunities: () => Promise.resolve([]) }));
vi.mock("../../api/people.js", () => ({ listPeople: listPeopleMock }));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: null }),
  temCapacidade: () => true,
}));
vi.mock("../../shared/permissao.js", () => ({
  usePodeEscrever: () => true,
  podeEscreverNaEmpresa: () => true,
  EscritaDaFicha: ({ children }: { children: unknown }) => children,
}));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));
vi.mock("../../shared/ArchiveAction.js", () => ({
  useArchiveAction: () => ({
    request: vi.fn(),
    target: null,
    pending: false,
    error: null,
    conflict: null,
    confirm: vi.fn(),
    close: vi.fn(),
  }),
  ArchiveConfirmDialog: () => null,
  ArchivedBadge: () => null,
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({ CustomFieldsDetailSection: () => null }));
vi.mock("../admin/AdminAuditTrailPage.js", () => ({
  ACTION_LABEL: {},
  summarizeChanges: () => "",
}));
vi.mock("../activities/ActivityTimeline.js", () => ({ ActivityTimeline: () => null }));
vi.mock("../documents/DocumentsPanel.js", () => ({ DocumentsPanel: () => null }));
vi.mock("../people/CreatePersonDialog.js", () => ({ CreatePersonDialog: () => null }));
vi.mock("./CompanyEnrichmentCard.js", async () => {
  const React = await import("react");
  return {
    // Cada montagem do card é uma nova busca do enriquecimento (o card carrega no efeito de montagem).
    CompanyEnrichmentCard: () => {
      React.useEffect(() => {
        enrichmentCardMontagens();
      }, []);
      return null;
    },
  };
});
vi.mock("./CompanyHierarchyTab.js", () => ({ CompanyHierarchyTab: () => null }));
vi.mock("./CompanyPeopleTable.js", () => ({ CompanyPeopleTable: () => null }));
vi.mock("./CompanyProductsPanel.js", () => ({ CompanyProductsPanel: () => null }));
vi.mock("./EditCompanyDialog.js", () => ({
  EditCompanyDialog: ({
    onUpdated,
    company,
  }: {
    onUpdated: (c: CompanyDetailDto) => void;
    company: CompanyDetailDto;
  }) => (
    <button type="button" onClick={() => onUpdated({ ...company, taxId: null })}>
      salvar sem CNPJ
    </button>
  ),
}));
vi.mock("./AccountIntelligencePanel.js", async () => {
  const real = await vi.importActual<typeof import("./AccountIntelligencePanel.js")>(
    "./AccountIntelligencePanel.js",
  );
  return {
    ...real,
    AccountIntelligencePanel: () => null,
    useAccountIntelligencePanelData: () => ({
      loading: true,
      error: null,
      panel: null,
      busy: false,
      notice: null,
    }),
  };
});

import { CompanyDetailPage } from "./CompanyDetailPage.js";

function empresa(over: Partial<CompanyDetailDto>): CompanyDetailDto {
  return {
    id: "c1",
    name: "Acme",
    legalName: null,
    taxId: "33.000.167/0001-01",
    domain: null,
    origin: null,
    sector: "TI",
    segment: null,
    type: "cliente",
    ownerUserId: null,
    ownerName: null,
    relationshipStatus: "ativo",
    potential: null,
    lastInteractionAt: null,
    lastInteractionSummary: null,
    nextAction: null,
    tags: [],
    economicGroupId: null,
    economicGroupName: null,
    isStrategic: false,
    customFields: {},
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...over,
  } as unknown as CompanyDetailDto;
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("CompanyDetailPage — CNPJ apagado ou trocado (CRM-L9)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listPeopleMock.mockResolvedValue([]);
  });

  it("ao salvar sem CNPJ a ficha refaz empresa, pessoas e enriquecimento, sem recarregar a página", async () => {
    getCompanyMock.mockResolvedValueOnce(empresa({}));
    getCompanyMock.mockResolvedValue(empresa({ taxId: null }));
    render(<CompanyDetailPage />);
    await userEvent.click(await screen.findByRole("button", { name: "salvar sem CNPJ" }));
    await waitFor(() => expect(getCompanyMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listPeopleMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(enrichmentCardMontagens).toHaveBeenCalledTimes(2));
  });
});
