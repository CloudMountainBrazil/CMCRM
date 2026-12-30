import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const { listAiRuns, listAgents } = vi.hoisted(() => ({
  listAiRuns: vi.fn(),
  listAgents: vi.fn(),
}));
vi.mock("../../api/ai.js", () => ({
  listAiRuns,
  listAgents,
  getAiRun: vi.fn(),
  runAgent: vi.fn(),
  getCustoDeIa: vi.fn(async () => ({ disponivel: true, mensagem: "Pode custar até US$ 0,01." })),
}));
vi.mock("../../api/search.js", () => ({ searchGlobal: vi.fn() }));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminAiRunsPage } = await import("./AdminAiRunsPage.js");

const ID_DA_EXECUCAO = "f00dbabe-1111-2222-3333-444455556666";

/** K-CRM-D, D-4 e classe (b): o trace da execução não mostra pedaço de ID nem modo/agente crus. */
describe("Execuções de IA — trace legível", () => {
  it("cabeçalho do trace sem ID; lista com agente, modo e alvo por rótulo", async () => {
    listAgents.mockResolvedValue([]);
    listAiRuns.mockResolvedValue([
      {
        id: ID_DA_EXECUCAO,
        agentKey: "gestor-comercial",
        mode: "dry_run",
        targetType: "opportunity",
        targetId: null,
        status: "concluido",
        output: null,
        evidence: null,
        confidence: null,
        errorMessage: null,
        tokensInput: 1,
        tokensOutput: 2,
        costUsd: null,
        createdAt: "2026-11-10T10:00:00.000Z",
      },
    ]);
    const { container } = render(<AdminAiRunsPage />);
    const item = await screen.findByText(/Agente Gestor Comercial · Simulação/);
    expect(item.textContent).toContain("Oportunidade");
    fireEvent.click(item);
    expect(container.textContent).toContain("Detalhe da execução");
    expect(container.textContent).not.toContain("f00dbabe");
    expect(container.textContent).not.toContain("dry_run");
    expect(container.textContent).not.toContain("gestor-comercial");
  });
});
