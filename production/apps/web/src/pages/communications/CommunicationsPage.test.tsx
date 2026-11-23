import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CommunicationDto,
  CommunicationMessageDto,
  ContactMapDto,
} from "../../api/communications.js";
import type { ShellData } from "../../shell/useSession.js";

const {
  listCommunicationsMock,
  listCommunicationMessagesMock,
  sendCommunicationMessageMock,
  claimCommunicationMock,
  getContactMapMock,
} = vi.hoisted(() => ({
  listCommunicationsMock: vi.fn(),
  listCommunicationMessagesMock: vi.fn(),
  sendCommunicationMessageMock: vi.fn(),
  claimCommunicationMock: vi.fn(),
  getContactMapMock: vi.fn(),
}));

vi.mock("../../api/communications.js", () => ({
  listCommunications: listCommunicationsMock,
  listCommunicationMessages: listCommunicationMessagesMock,
  sendCommunicationMessage: sendCommunicationMessageMock,
  claimCommunication: claimCommunicationMock,
  getContactMap: getContactMapMock,
}));

vi.mock("../../shell/useSession.js", () => ({
  useShellData: (): ShellData => ({
    organization: {
      id: "org-1",
      name: "Empresa Azul",
      slug: "empresa-azul",
      emailSignatureTemplate: null,
      uploadMaxBytes: 10_000_000,
    },
    user: {
      id: "u1",
      name: "Ana Vendas",
      email: "ana@empresaazul.test",
      role: "member",
      phone: null,
      jobTitle: "Executiva de contas",
      // CMCRM-020 (QA F2): Responder/Encaminhar/Assumir agora exigem `business.write`
      // (mesma capacidade que `BusinessWriteGuard` já exige no servidor) — sem isto os
      // testes abaixo clicariam em botões desabilitados.
      capabilities: ["business.write"],
    },
    navCounts: { communications: 0, approvals: 0, leads: 0, messages: 0 },
    presalesConfigured: false,
    cmiamAdminUrl: null,
    loading: false,
    indisponivel: false,
    motivoDaIndisponibilidade: null,
  }),
  temCapacidade: (user: ShellData["user"], capability: string): boolean => {
    if (!user) return false;
    if (user.role === "org_admin") return true;
    return user.capabilities.includes(capability);
  },
}));

const { CommunicationsPage } = await import("./CommunicationsPage.js");

function buildThread(overrides: Partial<CommunicationDto> = {}): CommunicationDto {
  return {
    id: "comm-1",
    channel: "email",
    contactPhone: "",
    contactEmail: "carlos@comprador.test",
    contactName: "Carlos Comprador",
    subject: "Proposta comercial",
    status: "aguardando_humano",
    companyId: null,
    companyName: null,
    opportunityId: null,
    opportunityName: null,
    personId: null,
    personName: null,
    assigneeUserId: null,
    assigneeUserName: null,
    createdByUserId: null,
    lastMessageAt: "2026-08-15T12:00:00.000Z",
    lastMessagePreview: "Segue a proposta em anexo.",
    lastMessageDirection: "inbound",
    messageCount: 1,
    hasAttachments: false,
    createdAt: "2026-08-14T12:00:00.000Z",
    updatedAt: "2026-08-15T12:00:00.000Z",
    ...overrides,
  };
}

function buildMessage(overrides: Partial<CommunicationMessageDto> = {}): CommunicationMessageDto {
  return {
    id: "msg-1",
    direction: "inbound",
    kind: "text",
    body: "Segue a proposta em anexo.",
    bodyHtml: null,
    waMessageId: null,
    deliveryStatus: null,
    authorUserId: null,
    authorName: null,
    fromAddress: null,
    fromName: null,
    toAddresses: null,
    ccAddresses: null,
    bccAddresses: null,
    subject: null,
    sentAt: "2026-08-15T12:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}

const CONTACT_MAP_VAZIO: ContactMapDto = {
  timezone: "America/Sao_Paulo",
  cells: [],
  total: 0,
  peak: null,
};

/**
 * doc 19 Fase de Interface, tarefa A4: `CommunicationsPage` passa a usar o `Tabs` do
 * design-system com `fillHeight`. A troca de aba já é coberta indiretamente pelos testes de
 * `EmailQueueView`/`ContactMapView`; o que falta e é NOVO aqui é a garantia estrutural que a
 * exceção antiga protegia — a caixa de e-mail rola DENTRO do painel, não a página. `jsdom` não
 * calcula layout, então a prova é de ESTRUTURA: a cadeia flex/`min-h-0` do topo da página até
 * o contêiner que de fato rola (`email-thread-list`) não pode ter um elo que a quebre. A prova
 * visual, com lista longa de verdade, é do master, no navegador.
 */
describe("CommunicationsPage", () => {
  beforeEach(() => {
    const muitasThreads = Array.from({ length: 40 }, (_, i) =>
      buildThread({ id: `comm-${i}`, subject: `Assunto ${i}` }),
    );
    listCommunicationsMock.mockReset().mockResolvedValue(muitasThreads);
    listCommunicationMessagesMock.mockReset().mockResolvedValue([buildMessage()]);
    sendCommunicationMessageMock.mockReset().mockResolvedValue(undefined);
    claimCommunicationMock.mockReset().mockResolvedValue(undefined);
    getContactMapMock.mockReset().mockResolvedValue(CONTACT_MAP_VAZIO);
  });

  it("abre em Caixa de entrada e troca para Mapa de contato ao clicar na aba", async () => {
    const user = userEvent.setup();
    render(<CommunicationsPage />);

    await waitFor(() => expect(screen.getByTestId("email-thread-list")).toBeInTheDocument());

    await user.click(screen.getByRole("tab", { name: "Mapa de contato" }));
    await waitFor(() => expect(getContactMapMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("email-thread-list")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Caixa de entrada" }));
    await waitFor(() => expect(screen.getByTestId("email-thread-list")).toBeInTheDocument());
  });

  it("a lista longa rola DENTRO do painel: a cadeia flex/min-h-0 chega sem quebra até o contêiner com rolagem própria", async () => {
    render(<CommunicationsPage />);
    await waitFor(() => expect(screen.getByTestId("email-thread-list")).toBeInTheDocument());

    // O contêiner que efetivamente rola tem overflow-y-auto próprio (EmailQueueView.tsx,
    // inalterado por esta tarefa).
    const threadList = screen.getByTestId("email-thread-list");
    expect(threadList.className).toMatch(/overflow-y-auto/);

    // A cadeia até o topo da página não pode ter um elo sem `min-h-0`/flex: é exatamente
    // essa quebra que fazia a página inteira rolar antes do `fillHeight` existir.
    const tabpanel = threadList.closest('[role="tabpanel"]');
    expect(tabpanel).not.toBeNull();
    expect(tabpanel!.className).toMatch(/min-h-0/);
    expect(tabpanel!.className).toMatch(/flex-1/);
    expect(tabpanel!.className).toMatch(/overflow-y-auto/);

    const tabsRoot = tabpanel!.parentElement;
    expect(tabsRoot).not.toBeNull();
    expect(tabsRoot!.className).toMatch(/flex/);
    expect(tabsRoot!.className).toMatch(/min-h-0/);

    const pagina = tabsRoot!.parentElement;
    expect(pagina).not.toBeNull();
    expect(pagina!.className).toMatch(/h-full/);
    expect(pagina!.className).toMatch(/min-h-0/);
    expect(pagina!.className).toMatch(/flex-1/);

    // Nenhum nó entre a lista e o painel de abas perde `min-h-0`: se algum tivesse altura
    // "auto" sem essa classe, o overflow do painel nunca dispararia e quem rolaria seria o
    // ancestral mais próximo com altura definida — no limite, a página.
    let node: HTMLElement | null = threadList.parentElement;
    while (node && node !== tabpanel) {
      expect(node.className).toMatch(/min-h-0/);
      node = node.parentElement;
    }
  });
});
