import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { LeadDto } from "../../api/leads.js";

const { getLeadMock } = vi.hoisted(() => ({ getLeadMock: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ leadId: "l1" }),
}));
vi.mock("../../api/ai.js", () => ({ getAiRun: vi.fn(), runAgent: vi.fn() }));
vi.mock("../../api/leads.js", () => ({
  getLead: getLeadMock,
  getLeadScoreExplanation: vi.fn(),
  updateLead: vi.fn(),
}));
vi.mock("../../shell/useSession.js", () => ({ useShellData: () => ({ user: null }) }));
vi.mock("../../shared/permissao.js", () => ({ usePodeEscrever: () => false }));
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
vi.mock("./ConvertLeadDialog.js", () => ({ ConvertLeadDialog: () => null }));
vi.mock("../licitacoes/DoLead.js", () => ({ LicitacaoDoLeadSecao: () => null }));
vi.mock("../documents/DocumentsPanel.js", () => ({ DocumentsPanel: () => null }));
vi.mock("./CreateLeadDialog.js", () => ({ LEAD_ORIGIN_LABEL: {} }));

import { LeadDetailPage } from "./LeadDetailPage.js";

function lead(score: number, scoreSeverity: LeadDto["scoreSeverity"]) {
  return {
    id: "l1",
    contactName: "Ana",
    origin: "manual",
    status: "novo",
    channelHandle: "ana@x.com",
    message: null,
    ownerUserId: null,
    ownerName: null,
    convertedCompanyId: null,
    convertedCompanyName: null,
    convertedOpportunityId: null,
    ambiguousMatches: [],
    aiSuggestionPending: false,
    score,
    scoreSeverity,
    scoreFactors: [],
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    customFields: {},
  } as unknown as LeadDto;
}

describe("LeadDetailPage — faixa da pontuação em texto (CRM-L9)", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [62, "quente", "Quente"],
    [52, "neutro", "Morno"],
    [41, "frio", "Frio"],
  ] as const)(
    "score %i (%s) mostra “%s” e mantém “parcial” só como nota própria",
    async (score, faixa, texto) => {
      getLeadMock.mockResolvedValue(lead(score, faixa));
      render(<LeadDetailPage />);
      expect(await screen.findByText(texto)).toBeInTheDocument();
      expect(screen.queryByText("parcial")).not.toBeInTheDocument();
      expect(screen.getByText(/pontuação parcial: só a origem pesa/)).toBeInTheDocument();
    },
  );
});
