import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { definirUsuarioDaSessao } from "../../shared/permissao.js";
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
const { usuarioMock } = vi.hoisted(() => ({
  usuarioMock: { atual: null as null | { id: string; role: string; profileSlug: string | null } },
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: usuarioMock.atual }),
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
vi.mock("./EditCompanyDialog.js", () => ({
  EditCompanyDialog: () => <button type="button">Editar</button>,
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

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function entrar(id: string, role: "org_admin" | "member", profileSlug: string | null) {
  usuarioMock.atual = { id, role, profileSlug };
  definirUsuarioDaSessao({ role, capabilities: ["business.write"] });
}

/**
 * CRM-L12b — a ficha de empresa SEM dono abre para o Executivo (leitura), mas a API recusa a
 * escrita (404, só o dono edita): então nem "Editar" nem o lápis dos cards aparecem.
 */
describe("CompanyDetailPage — escrita só para quem a API deixa salvar (CRM-L12b)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("Executivo na empresa SEM dono: sem Editar e sem lápis de card", async () => {
    entrar("exec-1", "member", "executivo-comercial");
    getCompanyMock.mockResolvedValue(empresa({ ownerUserId: null }));
    render(<CompanyDetailPage />);
    await screen.findByText("Dados da empresa");
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Editar dados da empresa")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Editar próximos passos")).not.toBeInTheDocument();
  });

  it("Executivo na PRÓPRIA empresa: Editar e lápis aparecem", async () => {
    entrar("exec-1", "member", "executivo-comercial");
    getCompanyMock.mockResolvedValue(empresa({ ownerUserId: "exec-1" }));
    render(<CompanyDetailPage />);
    await screen.findByText("Dados da empresa");
    expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument();
    expect(screen.getByLabelText("Editar dados da empresa")).toBeInTheDocument();
  });

  it.each([
    ["Gestor", "member", "gestor-comercial"],
    ["Administrador", "org_admin", null],
  ] as const)("%s na empresa sem dono: continua editando", async (_n, role, slug) => {
    entrar("u-x", role, slug);
    getCompanyMock.mockResolvedValue(empresa({ ownerUserId: null }));
    render(<CompanyDetailPage />);
    await screen.findByText("Dados da empresa");
    expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument();
    expect(screen.getByLabelText("Editar dados da empresa")).toBeInTheDocument();
  });
});
