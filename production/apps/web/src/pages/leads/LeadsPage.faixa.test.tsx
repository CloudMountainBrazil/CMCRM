import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { LeadDto } from "../../api/leads.js";

const { listLeadsMock } = vi.hoisted(() => ({ listLeadsMock: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ Link: () => null, useNavigate: () => vi.fn() }));
vi.mock("../../api/leads.js", () => ({ listLeads: listLeadsMock, updateLead: vi.fn() }));
vi.mock("../../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("../../shell/useSession.js", () => ({ useShellData: () => ({ user: null }) }));
vi.mock("../../shared/permissao.js", () => ({ usePodeEscrever: () => false }));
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
  ArchiveFilterToggle: () => null,
  ArchivedBadge: () => null,
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({
  CustomFieldFilterValueInput: () => null,
  useCustomFieldDefinitions: () => [],
}));
vi.mock("./CreateLeadDialog.js", () => ({
  CreateLeadDialog: () => null,
  LEAD_ORIGIN_LABEL: {},
}));

import { LeadsPage } from "./LeadsPage.js";

function lead(id: string, nome: string, score: number, scoreSeverity: LeadDto["scoreSeverity"]) {
  return {
    id,
    contactName: nome,
    origin: "manual",
    status: "novo",
    channelHandle: `${id}@x.com`,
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

describe("LeadsPage — faixa da pontuação em texto (CRM-L9)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mostra Quente, Morno e Frio (e nunca “parcial”) no selo de cada faixa", async () => {
    listLeadsMock.mockResolvedValue([
      lead("a", "Ana", 60, "quente"),
      lead("b", "Beto", 52, "neutro"),
      lead("c", "Caio", 40, "frio"),
    ]);
    render(<LeadsPage />);
    expect(await screen.findByText("Quente")).toBeInTheDocument();
    expect(screen.getByText("Morno")).toBeInTheDocument();
    expect(screen.getByText("Frio")).toBeInTheDocument();
    expect(screen.queryByText("parcial")).not.toBeInTheDocument();
  });
});
