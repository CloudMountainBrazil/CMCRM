import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const { getCompanyMock, listAuditLogMock, sessao } = vi.hoisted(() => ({
  getCompanyMock: vi.fn(),
  listAuditLogMock: vi.fn(),
  sessao: { role: "member" as "member" | "org_admin" },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ companyId: "c1" }),
}));
vi.mock("../../api/companies.js", () => ({ getCompany: getCompanyMock, updateCompany: vi.fn() }));
vi.mock("../../api/audit.js", () => ({ listAuditLog: listAuditLogMock }));
vi.mock("../../api/communications.js", () => ({ listCommunications: () => Promise.resolve([]) }));
vi.mock("../../api/opportunities.js", () => ({ listOpportunities: () => Promise.resolve([]) }));
vi.mock("../../api/people.js", () => ({ listPeople: () => Promise.resolve([]) }));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: { role: sessao.role } }),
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

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  getCompanyMock.mockResolvedValue({
    id: "c1",
    name: "Acme",
    sector: "TI",
    type: "cliente",
    relationshipStatus: "ativo",
    tags: [],
    customFields: {},
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
  });
  listAuditLogMock.mockResolvedValue({ items: [] });
});

describe("CompanyDetailPage — trilha de auditoria (CRM-AUD)", () => {
  it("(a) perfil sem a permissão: não chama /audit-log e não mostra a aba Histórico", async () => {
    sessao.role = "member";
    render(<CompanyDetailPage />);
    await screen.findByText("Dados da empresa");
    expect(listAuditLogMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("tab", { name: /Histórico/ })).not.toBeInTheDocument();
  });

  it("(b) Administrador: pede a trilha da empresa e a aba Histórico existe", async () => {
    sessao.role = "org_admin";
    render(<CompanyDetailPage />);
    await screen.findByText("Dados da empresa");
    expect(screen.getByRole("tab", { name: /Histórico/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(listAuditLogMock).toHaveBeenCalledWith({ entityTable: "companies", entityId: "c1" }),
    );
  });
});
