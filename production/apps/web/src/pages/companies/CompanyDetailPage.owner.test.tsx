import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { CompanyDetailDto } from "../../api/companies.js";

const { getCompanyMock } = vi.hoisted(() => ({ getCompanyMock: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ companyId: "c1" }),
}));
vi.mock("../../api/companies.js", () => ({ getCompany: getCompanyMock, updateCompany: vi.fn() }));
vi.mock("../../api/audit.js", () => ({ listAuditLog: () => Promise.resolve({ items: [] }) }));
vi.mock("../../api/communications.js", () => ({ listCommunications: () => Promise.resolve([]) }));
vi.mock("../../api/opportunities.js", () => ({ listOpportunities: () => Promise.resolve([]) }));
vi.mock("../../api/people.js", () => ({ listPeople: () => Promise.resolve([]) }));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: null }),
  temCapacidade: () => false,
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
vi.mock("./CompanyEnrichmentCard.js", () => ({ CompanyEnrichmentCard: () => null }));
vi.mock("./CompanyHierarchyTab.js", () => ({ CompanyHierarchyTab: () => null }));
vi.mock("./CompanyPeopleTable.js", () => ({ CompanyPeopleTable: () => null }));
vi.mock("./CompanyProductsPanel.js", () => ({ CompanyProductsPanel: () => null }));
vi.mock("./EditCompanyDialog.js", () => ({ EditCompanyDialog: () => null }));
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
    taxId: null,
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

async function cartaoDadosDaEmpresa() {
  const titulo = await screen.findByText("Dados da empresa");
  return titulo.closest("section, article, div[class*=card], div")!.parentElement!;
}

beforeAll(() => {
  // A barra de abas mede o próprio tamanho; jsdom não tem ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("CompanyDetailPage — linha Responsável (ES1)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("com dono, mostra o nome no card “Dados da empresa”", async () => {
    getCompanyMock.mockResolvedValue(empresa({ ownerUserId: "u1", ownerName: "Ana Souza" }));
    render(<CompanyDetailPage />);
    const card = await cartaoDadosDaEmpresa();
    expect(within(card).getByText("Responsável")).toBeInTheDocument();
    expect(within(card).getByText("Ana Souza")).toBeInTheDocument();
    expect(within(card).queryByText("Sem responsável")).not.toBeInTheDocument();
  });

  it("sem dono, mostra “Sem responsável”", async () => {
    getCompanyMock.mockResolvedValue(empresa({ ownerUserId: null, ownerName: null }));
    render(<CompanyDetailPage />);
    const card = await cartaoDadosDaEmpresa();
    expect(within(card).getByText("Responsável")).toBeInTheDocument();
    expect(within(card).getByText("Sem responsável")).toBeInTheDocument();
  });
});
