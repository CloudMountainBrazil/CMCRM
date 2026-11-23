import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CommunicationDto, CommunicationMessageDto } from "../../api/communications.js";
import type { ShellData } from "../../shell/useSession.js";

const {
  listCommunicationsMock,
  listCommunicationMessagesMock,
  sendCommunicationMessageMock,
  claimCommunicationMock,
  createCommunicationMock,
} = vi.hoisted(() => ({
  listCommunicationsMock: vi.fn(),
  listCommunicationMessagesMock: vi.fn(),
  sendCommunicationMessageMock: vi.fn(),
  claimCommunicationMock: vi.fn(),
  createCommunicationMock: vi.fn(),
}));

vi.mock("../../api/communications.js", () => ({
  listCommunications: listCommunicationsMock,
  listCommunicationMessages: listCommunicationMessagesMock,
  sendCommunicationMessage: sendCommunicationMessageMock,
  claimCommunication: claimCommunicationMock,
  createCommunication: createCommunicationMock,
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

const { EmailQueueView } = await import("./EmailQueueView.js");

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

/**
 * Fase 2 (doc 18 §2 item 2): baseline de `EmailQueueView` (cc88, maior função do app) ANTES
 * de decompor em subcomponentes — cobre seleção de thread, abertura do composer
 * (responder/encaminhar/nota), envio, e assumir conversa. Roda de novo, sem alterar nenhuma
 * asserção, depois da decomposição.
 */
describe("EmailQueueView", () => {
  beforeEach(() => {
    listCommunicationsMock.mockReset().mockResolvedValue([buildThread()]);
    listCommunicationMessagesMock.mockReset().mockResolvedValue([buildMessage()]);
    sendCommunicationMessageMock.mockReset().mockResolvedValue(undefined);
    claimCommunicationMock.mockReset().mockResolvedValue(undefined);
    createCommunicationMock.mockReset();
  });

  it("carrega a fila, seleciona a 1ª thread automaticamente e mostra a mensagem", async () => {
    render(<EmailQueueView />);

    await waitFor(() => expect(screen.getByTestId("email-thread-item")).toBeInTheDocument());
    expect(
      within(screen.getByTestId("email-thread-list")).getByText("Proposta comercial"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("email-message-card")).toHaveTextContent(
        "Segue a proposta em anexo.",
      ),
    );
  });

  it("abrir composer de resposta pré-preenche destinatário e assunto, e enviar chama a API", async () => {
    const user = userEvent.setup();
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-message-card")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Responder" }));
    expect(screen.getByTestId("email-compose-panel")).toBeInTheDocument();
    expect(screen.getByDisplayValue("carlos@comprador.test")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Re: Proposta comercial")).toBeInTheDocument();

    const editor = screen.getByLabelText("Corpo do e-mail");
    await user.type(editor, "Obrigado pelo contato.");

    await user.click(screen.getByTestId("email-send-button"));

    await waitFor(() => expect(sendCommunicationMessageMock).toHaveBeenCalledTimes(1));
    const [threadId, payload] = sendCommunicationMessageMock.mock.calls[0]!;
    expect(threadId).toBe("comm-1");
    expect(payload.kind).toBe("text");
    expect(payload.to).toEqual(["carlos@comprador.test"]);
  });

  it("encaminhar deixa o destinatário vazio e usa o prefixo Fwd:", async () => {
    const user = userEvent.setup();
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-message-card")).toBeInTheDocument());

    await user.click(screen.getByTestId("email-forward-button"));
    expect(screen.getByDisplayValue("Fwd: Proposta comercial")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("destinatario@exemplo.com")).toHaveValue("");
  });

  it("nota interna envia sem destinatário/assunto", async () => {
    const user = userEvent.setup();
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-message-card")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Nota interna" }));
    await user.type(
      screen.getByPlaceholderText("Escreva uma nota interna…"),
      "Cliente pediu desconto.",
    );
    await user.click(screen.getByTestId("email-send-button"));

    await waitFor(() => expect(sendCommunicationMessageMock).toHaveBeenCalledTimes(1));
    const [, payload] = sendCommunicationMessageMock.mock.calls[0]!;
    expect(payload.kind).toBe("note");
    expect(payload.body).toBe("Cliente pediu desconto.");
  });

  it("assumir conversa chama claimCommunication quando a thread não tem responsável", async () => {
    const user = userEvent.setup();
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-message-card")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Assumir" }));
    await waitFor(() => expect(claimCommunicationMock).toHaveBeenCalledWith("comm-1"));
  });

  /**
   * doc 19 Fase 3 (A05/D08) — a anatomia que a tela não tinha, e a honestidade sobre o que
   * ela não sabe.
   */
  it("mensagem com cabeçalho mostra De, Para e Cc reais", async () => {
    listCommunicationMessagesMock.mockResolvedValue([
      buildMessage({
        fromAddress: "joana@comprador.test",
        fromName: "Joana Mendes",
        toAddresses: [
          { address: "comercial@empresaazul.test", name: "Comercial" },
          { address: "compras@comprador.test", name: null },
        ],
        ccAddresses: [{ address: "diretoria@comprador.test", name: null }],
      }),
    ]);
    render(<EmailQueueView />);

    await waitFor(() => expect(screen.getByTestId("email-message-header")).toBeInTheDocument());
    expect(screen.getByTestId("email-message-from")).toHaveTextContent(
      "Joana Mendes <joana@comprador.test>",
    );
    const destinatarios = screen.getByTestId("email-message-recipients");
    expect(destinatarios).toHaveTextContent("compras@comprador.test");
    expect(destinatarios).toHaveTextContent("diretoria@comprador.test");
    expect(screen.queryByTestId("email-header-unavailable")).not.toBeInTheDocument();
  });

  it("mensagem sem cabeçalho diz que não sabe, em vez de mostrar o contato como remetente conferido", async () => {
    render(<EmailQueueView />);

    await waitFor(() => expect(screen.getByTestId("email-header-unavailable")).toBeInTheDocument());
    expect(screen.queryByTestId("email-message-recipients")).not.toBeInTheDocument();
  });

  it("histórico citado começa recolhido e abre no '…'", async () => {
    const user = userEvent.setup();
    listCommunicationMessagesMock.mockResolvedValue([
      buildMessage({
        body: "Fechado, pode seguir.\n\nEm ter., 18 de ago. de 2026 às 09:12, Ana escreveu:\n> Podemos fechar?",
      }),
    ]);
    render(<EmailQueueView />);

    await waitFor(() => expect(screen.getByTestId("email-quote-toggle")).toBeInTheDocument());
    expect(screen.getByTestId("email-message-card")).toHaveTextContent("Fechado, pode seguir.");
    expect(screen.queryByTestId("email-quoted-body")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("email-quote-toggle"));
    expect(screen.getByTestId("email-quoted-body")).toHaveTextContent("Podemos fechar?");
  });

  it("thread sem assunto aparece como '(sem assunto)', nunca com o e-mail do contato no lugar", async () => {
    listCommunicationsMock.mockResolvedValue([buildThread({ subject: null })]);
    render(<EmailQueueView />);

    await waitFor(() => expect(screen.getByTestId("email-thread-list")).toBeInTheDocument());
    expect(
      within(screen.getByTestId("email-thread-list")).getByText("(sem assunto)"),
    ).toBeInTheDocument();
  });

  it("troca de pasta e filtro de status filtram a lista de threads", async () => {
    listCommunicationsMock.mockResolvedValue([
      buildThread({ id: "comm-1", subject: "Recebido", lastMessageDirection: "inbound" }),
      buildThread({ id: "comm-2", subject: "Enviado", lastMessageDirection: "outbound" }),
    ]);
    const user = userEvent.setup();
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-thread-list")).toBeInTheDocument());
    const threadList = () => within(screen.getByTestId("email-thread-list"));
    await waitFor(() => expect(threadList().getByText("Recebido")).toBeInTheDocument());
    expect(threadList().queryByText("Enviado")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("email-folder-sent"));
    await waitFor(() => expect(threadList().getByText("Enviado")).toBeInTheDocument());
    expect(threadList().queryByText("Recebido")).not.toBeInTheDocument();
  });

  /**
   * CMCRM-030 (QA F4, 10/11/2026): "+ Novo e-mail" ficava desabilitado por não existir
   * `POST /communications` — agora chama de verdade e seleciona a thread nova depois que
   * ela aparece em `queue.data` (`pendingSelectId`, para não ser revertido pela correção de
   * seleção obsoleta que roda antes do refetch resolver).
   */
  it("+ Novo e-mail abre o compositor sem thread selecionada, chama POST /communications e seleciona a thread criada", async () => {
    const user = userEvent.setup();
    const novaThread = buildThread({
      id: "comm-new",
      contactEmail: "novo@contato.test",
      contactName: null,
      subject: "Primeiro contato",
      lastMessageDirection: "outbound",
    });
    createCommunicationMock.mockResolvedValue(novaThread);
    render(<EmailQueueView />);
    await waitFor(() => expect(screen.getByTestId("email-message-card")).toBeInTheDocument());

    await user.click(screen.getByTestId("email-new-button"));
    expect(screen.getByTestId("email-compose-panel")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("destinatario@exemplo.com")).toHaveValue("");
    expect(screen.getByPlaceholderText("Assunto desta conversa")).toHaveValue("");

    await user.type(screen.getByPlaceholderText("destinatario@exemplo.com"), "novo@contato.test");
    await user.type(screen.getByPlaceholderText("Assunto desta conversa"), "Primeiro contato");
    await user.type(screen.getByLabelText("Corpo do e-mail"), "Olá, tudo bem?");

    // Só depois do clique a lista passa a incluir a thread criada — reproduz a ordem real
    // (refetch só acontece depois do POST resolver).
    listCommunicationsMock.mockResolvedValue([buildThread(), novaThread]);

    await user.click(screen.getByTestId("email-send-button"));

    await waitFor(() => expect(createCommunicationMock).toHaveBeenCalledTimes(1));
    const [payload] = createCommunicationMock.mock.calls[0]!;
    expect(payload.to).toEqual(["novo@contato.test"]);
    expect(payload.subject).toBe("Primeiro contato");
    expect(payload.body).toContain("Olá, tudo bem?");

    await waitFor(() =>
      expect(screen.queryByTestId("email-compose-panel")).not.toBeInTheDocument(),
    );
    await waitFor(() => within(screen.getByTestId("email-reader")).getByText("Primeiro contato"));
  });
});
