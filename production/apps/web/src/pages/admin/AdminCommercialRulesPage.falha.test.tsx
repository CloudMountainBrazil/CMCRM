import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../api/organizations.js", async (original) => ({
  ...(await original<typeof import("../../api/organizations.js")>()),
  getMyOrganization: vi.fn().mockRejectedValue(new Error("falhou")),
}));
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<typeof import("../../shell/useSession.js")>()),
  useShellData: () => ({ user: { id: "u1", role: "org_admin", capabilities: [] } }),
}));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminCommercialRulesPage } = await import("./AdminCommercialRulesPage.js");

describe("regras comerciais com falha de carga", () => {
  it("sem formulário para salvar por cima; oferece tentar de novo", async () => {
    render(<AdminCommercialRulesPage />);
    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Salvar/ })).not.toBeInTheDocument();
  });
});
