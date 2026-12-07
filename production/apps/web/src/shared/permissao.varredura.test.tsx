import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { definirUsuarioDaSessao } from "./permissao.js";

/**
 * CRM-AUD2, lacuna 2 — varredura do web inteiro: toda ação de escrita depende da permissão da
 * sessão (`business.write`, a mesma do `BusinessWriteGuard`) e todo GET que exige capacidade
 * (`reports.view`) só é pedido a quem a tem. Um teste por GRUPO de telas, cada um com o par
 * Visualizador (sem botão de escrita) × Executivo (com botão). A sessão é o estado que a casca
 * alimenta (`definirUsuarioDaSessao`), o mesmo que `usePodeEscrever` lê.
 */
const VISUALIZADOR = { role: "member", capabilities: ["reports.view"] } as const;
const EXECUTIVO = { role: "member", capabilities: ["business.write", "reports.view"] } as const;
const SEM_RELATORIOS = { role: "member", capabilities: ["business.write"] } as const;

vi.mock("../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shell/useSession.js")>();
  return {
    ...actual,
    useShellData: () => ({ user: null, organization: null }),
    useUsuarioDaSessao: () => ({ user: null, loading: false, erro: null }),
  };
});
vi.mock("../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("../api/opportunity-products.js", () => ({
  listOpportunityProducts: () =>
    Promise.resolve([
      {
        id: "item-1",
        opportunityId: "opp-1",
        productId: "p1",
        productCode: "LIC",
        productName: "Licença Base",
        productStatus: "ativo",
        quantity: "1.00",
        estimatedPrice: "100.00",
        notes: null,
        promotedProposalId: null,
        promotedProposalVersion: null,
        promotedProposalStatus: null,
        promotedAt: null,
        createdByUserId: null,
        createdByUserName: null,
        createdAt: "2026-09-01T12:00:00.000Z",
        updatedAt: "2026-09-01T12:00:00.000Z",
      },
    ]),
  getApprovedBom: () => Promise.resolve(null),
  promoteOpportunityProducts: vi.fn(),
  createOpportunityProduct: vi.fn(),
  updateOpportunityProduct: vi.fn(),
  removeOpportunityProduct: vi.fn(),
}));
vi.mock("../api/opportunity-messaging.js", () => ({
  getOpportunityMessages: () =>
    Promise.resolve({ id: "t1", opportunityId: "opp-1", messages: [], unreadCount: 0 }),
  sendOpportunityMessage: vi.fn(),
  downloadOpportunityMessageAttachment: vi.fn(),
}));
vi.mock("../pages/opportunities/useOpportunityMessagingLiveUpdates.js", () => ({
  useOpportunityMessagingLiveUpdates: () => undefined,
}));
vi.mock("../api/activities.js", () => ({
  listActivities: () =>
    Promise.resolve([
      {
        id: "a1",
        kind: "nota",
        subject: "Ligação",
        notes: null,
        occurredAt: "2026-09-01T12:00:00.000Z",
        createdByUserName: null,
        archivedAt: null,
      },
    ]),
  createActivity: vi.fn(),
  updateActivity: vi.fn(),
}));
vi.mock("../api/company-products.js", () => ({
  listCompanyProducts: () =>
    Promise.resolve([
      {
        id: "cp1",
        companyId: "c1",
        productId: "p1",
        productCode: "LIC",
        productName: "Licença Base",
        quantity: "1.00",
        estimatedPrice: "100.00",
        notes: null,
      },
    ]),
  createCompanyProduct: vi.fn(),
  updateCompanyProduct: vi.fn(),
  removeCompanyProduct: vi.fn(),
}));

function como(perfil: { role: "member"; capabilities: readonly string[] }) {
  definirUsuarioDaSessao({ role: perfil.role, capabilities: [...perfil.capabilities] });
}

describe("varredura do web — escrita só com a permissão da sessão (CRM-AUD2)", () => {
  it("grupo oportunidades: produtos, promoção e mensagens ao Pré-vendas", async () => {
    const { OpportunityProductsPanel } =
      await import("../pages/opportunities/OpportunityProductsPanel.js");
    const { OpportunityMessagingPanel } =
      await import("../pages/opportunities/OpportunityMessagingPanel.js");

    como(VISUALIZADOR);
    const produtos = render(<OpportunityProductsPanel opportunityId="opp-1" />);
    await screen.findByText("Licença Base");
    expect(screen.queryByRole("button", { name: "+ Produto" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Promover a Proposta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover" })).toBeNull();
    produtos.unmount();
    const mensagens = render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.queryByText("Carregando…")).toBeNull());
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
    mensagens.unmount();

    como(EXECUTIVO);
    render(<OpportunityProductsPanel opportunityId="opp-1" />);
    expect(await screen.findByRole("button", { name: "+ Produto" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Promover a Proposta" })).toBeTruthy();
  });

  it("grupo tarefas: 'Nova tarefa' só com business.write", async () => {
    const { CreateTaskDialog } = await import("../pages/tasks/CreateTaskDialog.js");
    como(VISUALIZADOR);
    const visualizador = render(<CreateTaskDialog onCreated={() => undefined} />);
    expect(screen.queryByRole("button", { name: "+ Tarefa" })).toBeNull();
    visualizador.unmount();
    como(EXECUTIVO);
    render(<CreateTaskDialog onCreated={() => undefined} />);
    expect(screen.getByRole("button", { name: "+ Tarefa" })).toBeTruthy();
  });

  it("grupo pessoas, leads, grupos econômicos e empresas: criar e vincular produto", async () => {
    const { CreatePersonDialog } = await import("../pages/people/CreatePersonDialog.js");
    const { CreateLeadDialog } = await import("../pages/leads/CreateLeadDialog.js");
    const { CreateEconomicGroupDialog } =
      await import("../pages/economic-groups/CreateEconomicGroupDialog.js");
    const { CompanyProductsPanel } = await import("../pages/companies/CompanyProductsPanel.js");
    const tudo = () => (
      <>
        <CreatePersonDialog onCreated={() => undefined} />
        <CreateLeadDialog onCreated={() => undefined} />
        <CreateEconomicGroupDialog onCreated={() => undefined} />
        <CompanyProductsPanel companyId="c1" />
      </>
    );
    como(VISUALIZADOR);
    const visualizador = render(tudo());
    await screen.findByText(/Licença Base/);
    for (const nome of [
      "+ Pessoa",
      "+ Lead",
      "+ Grupo econômico",
      "+ Produto",
      "Editar",
      "Remover",
    ])
      expect(screen.queryByRole("button", { name: nome })).toBeNull();
    visualizador.unmount();
    como(EXECUTIVO);
    render(tudo());
    await screen.findByText(/Licença Base/);
    for (const nome of [
      "+ Pessoa",
      "+ Lead",
      "+ Grupo econômico",
      "+ Produto",
      "Editar",
      "Remover",
    ])
      expect(screen.getByRole("button", { name: nome })).toBeTruthy();
  });

  it("grupo propostas: 'Nova proposta' só com business.write", async () => {
    const { CreateProposalDialog } = await import("../pages/proposals/CreateProposalDialog.js");
    como(VISUALIZADOR);
    const visualizador = render(
      <CreateProposalDialog opportunityId="opp-1" onCreated={() => undefined} />,
    );
    expect(screen.queryByRole("button", { name: "+ Proposta" })).toBeNull();
    visualizador.unmount();
    como(EXECUTIVO);
    render(<CreateProposalDialog opportunityId="opp-1" onCreated={() => undefined} />);
    expect(screen.getByRole("button", { name: "+ Proposta" })).toBeTruthy();
  });

  it("grupo agenda, reuniões e atividades: nova reunião e registrar/arquivar atividade", async () => {
    const { CreateMeetingDialog } = await import("../pages/meetings/CreateMeetingDialog.js");
    const { ActivityTimeline } = await import("../pages/activities/ActivityTimeline.js");
    const tudo = () => (
      <>
        <CreateMeetingDialog onCreated={() => undefined} />
        <ActivityTimeline companyId="c1" />
      </>
    );
    como(VISUALIZADOR);
    const visualizador = render(tudo());
    await screen.findByText("Ligação");
    expect(screen.queryByRole("button", { name: "+ Reunião" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Registrar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Arquivar" })).toBeNull();
    visualizador.unmount();
    como(EXECUTIVO);
    render(tudo());
    await screen.findByText("Ligação");
    expect(screen.getByRole("button", { name: "+ Reunião" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Registrar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Arquivar" })).toBeTruthy();
  });

  it("grupo pipeline e relatórios: GET de analytics só para quem tem reports.view", async () => {
    const { PipelinePage } = await import("../pages/pipeline/PipelinePage.js");
    const { ReportsPage } = await import("../pages/reports/ReportsPage.js");
    como(SEM_RELATORIOS);
    const pipeline = render(<PipelinePage />);
    expect(screen.getByText("Seu perfil de acesso não inclui o Pipeline")).toBeTruthy();
    pipeline.unmount();
    render(<ReportsPage />);
    expect(screen.getByText("Seu perfil de acesso não inclui os Relatórios")).toBeTruthy();
  });
});
