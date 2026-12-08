import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { collectRenderedText, findRawIdentifiers } from "../../shared/assertNoRawIdentifiers.js";

const { listAiRuns, getCompany, getOpportunity } = vi.hoisted(() => ({
  listAiRuns: vi.fn(),
  getCompany: vi.fn(),
  getOpportunity: vi.fn(),
}));
vi.mock("../../api/ai.js", () => ({ listAiRuns }));
vi.mock("../../api/companies.js", () => ({ getCompany }));
vi.mock("../../api/leads.js", () => ({ getLead: vi.fn() }));
vi.mock("../../api/opportunities.js", () => ({ getOpportunity }));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminAuditPage } = await import("./AdminAuditPage.js");

const UUID = "abcdef12-3456-7890-abcd-ef1234567890";

/** K-CRM-D, D-1/D-2: agente e alvo da execução por rótulo e nome, nunca chave/ID cru. */
describe("Auditoria de IA — agente e alvo legíveis", () => {
  it("mostra o rótulo do agente e 'Empresa: nome', sem chave nem prefixo de ID", async () => {
    listAiRuns.mockResolvedValue([
      {
        id: "r1",
        agentKey: "qualidade-crm",
        targetType: "company",
        targetId: UUID,
        targetName: "Acme Ltda",
        status: "concluido",
        evidence: null,
        confidence: null,
        costUsd: null,
        createdAt: "2026-11-10T10:00:00.000Z",
      },
    ]);
    const { container } = render(<AdminAuditPage />);
    expect(await screen.findByText("Qualidade do CRM")).toBeInTheDocument();
    expect(await screen.findByText("Empresa: Acme Ltda")).toBeInTheDocument();
    const texto = collectRenderedText(container);
    expect(texto).not.toContain("qualidade-crm");
    expect(texto).not.toContain("abcdef12");
    expect(findRawIdentifiers(texto)).toEqual([]);
  });

  /**
   * CRM-FINAL1 D8: o nome vem na lista. Nenhum `GET /<tipo>/:id` por alvo (cada alvo apagado
   * virava um 404 no console); alvo sem nome diz "registro removido".
   */
  it("não pede cada alvo por id e mostra 'registro removido' quando o servidor não o nomeia", async () => {
    getCompany.mockClear();
    getOpportunity.mockClear();
    listAiRuns.mockResolvedValue([
      {
        id: "r2",
        agentKey: "qualidade-crm",
        targetType: "opportunity",
        targetId: UUID,
        targetName: null,
        status: "concluido",
        evidence: null,
        confidence: null,
        costUsd: null,
        createdAt: "2026-11-10T10:00:00.000Z",
      },
    ]);
    render(<AdminAuditPage />);
    expect(await screen.findByText("Oportunidade: registro removido")).toBeInTheDocument();
    expect(getOpportunity).not.toHaveBeenCalled();
    expect(getCompany).not.toHaveBeenCalled();
  });
});
