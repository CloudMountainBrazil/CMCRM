import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getAiCard: vi.fn(),
  getAiUsage: vi.fn(),
  getOrgAiSettings: vi.fn(),
  useShellData: vi.fn(),
}));

vi.mock("../../api/billing.js", async (original) => ({
  ...(await original<typeof import("../../api/billing.js")>()),
  getAiCard: api.getAiCard,
  getAiUsage: api.getAiUsage,
}));
vi.mock("../../api/ai.js", async (original) => ({
  ...(await original<typeof import("../../api/ai.js")>()),
  getOrgAiSettings: api.getOrgAiSettings,
}));
vi.mock("../../shell/useSession.js", () => ({ useShellData: api.useShellData }));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({
    children,
    actions,
  }: {
    children: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <div>
      {actions}
      {children}
    </div>
  ),
}));

const { AdminAiUsagePage } = await import("./AdminAiUsagePage.js");

function comPapel(role: "org_admin" | "member") {
  api.useShellData.mockReturnValue({
    organization: { id: "o1", name: "Demo" },
    user: { id: "u1", name: "Fulano", email: "f@x.test", role },
  });
}

beforeAll(() => {
  // A barra de abas mede o próprio tamanho; jsdom não tem ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

/** `PATCH /ai/org-settings` é do OrgAdminGuard (users.role === "org_admin"): o botão só aparece a quem salva. */
describe("AdminAiUsagePage — botões de edição por permissão", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAiCard.mockResolvedValue(null);
    api.getAiUsage.mockResolvedValue({ rows: [], notes: [], cmsaasAvailable: true });
    api.getOrgAiSettings.mockResolvedValue({
      aiEnabled: true,
      monthlyBudgetUsd: 100,
      autoAnalysisPerUserDaily: 20,
      autoAnalysisPerUserDailyDefault: 20,
      currentMonthUsageUsd: 0,
      currentMonthKey: "2026-12",
      providerVerification: [],
    });
  });

  it("administrador vê Editar limite e Editar orçamento", async () => {
    comPapel("org_admin");
    render(<AdminAiUsagePage />);
    await screen.findByTestId("limite-analise-automatica");
    expect(screen.getByRole("button", { name: "Editar limite" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Editar orçamento" })).toBeTruthy();
  });

  it("quem só lê vê o limite, sem os botões", async () => {
    comPapel("member");
    render(<AdminAiUsagePage />);
    const limite = await screen.findByTestId("limite-analise-automatica");
    await waitFor(() => expect(limite.textContent).toContain("20 por usuário"));
    expect(screen.queryByRole("button", { name: "Editar limite" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar orçamento" })).toBeNull();
  });
});
