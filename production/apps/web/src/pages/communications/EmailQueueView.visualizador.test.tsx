import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { CommunicationDto, CommunicationMessageDto } from "../../api/communications.js";
import type { ShellData } from "../../shell/useSession.js";

const {
  listCommunicationsMock,
  listCommunicationMessagesMock,
  sendCommunicationMessageMock,
  claimCommunicationMock,
} = vi.hoisted(() => ({
  listCommunicationsMock: vi.fn(),
  listCommunicationMessagesMock: vi.fn(),
  sendCommunicationMessageMock: vi.fn(),
  claimCommunicationMock: vi.fn(),
}));

vi.mock("../../api/communications.js", () => ({
  listCommunications: listCommunicationsMock,
  listCommunicationMessages: listCommunicationMessagesMock,
  sendCommunicationMessage: sendCommunicationMessageMock,
  claimCommunication: claimCommunicationMock,
}));

/**
 * CMCRM-020 (QA F2, U-CRMA-18/20) — mesma fila de `EmailQueueView.test.tsx`, mas com o
 * usuário no papel que o achado descreveu: Visualizador, `capabilities: []` (nenhuma, nem
 * `business.write`). D-VISUALIZADOR (dono, 08/11/2026): a fila continua LEGÍVEL (thread e
 * histórico aparecem) — só os botões de escrita (Responder/Encaminhar/Nota interna/Assumir)
 * precisam estar desabilitados, com o motivo visível, nunca escondidos sem explicação nem
 * ativos esperando o 403 do `BusinessWriteGuard`.
 */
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
      id: "u2",
      name: "Vitor Visualizador",
      email: "vitor@empresaazul.test",
      role: "member",
      phone: null,
      jobTitle: "Visualizador",
      capabilities: [],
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

describe("EmailQueueView — Visualizador (CMCRM-020)", () => {
  it("lê a thread normalmente, mas Responder/Encaminhar/Nota interna/Assumir vêm desabilitados com o motivo", async () => {
    listCommunicationsMock.mockReset().mockResolvedValue([buildThread()]);
    listCommunicationMessagesMock.mockReset().mockResolvedValue([buildMessage()]);

    render(<EmailQueueView />);

    // Continua podendo LER: a thread e a mensagem aparecem normalmente.
    await waitFor(() => expect(screen.getByTestId("email-thread-item")).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByTestId("email-message-card")).toHaveTextContent(
        "Segue a proposta em anexo.",
      ),
    );

    const motivo = "Seu perfil de acesso não escreve em comunicações";

    const responder = screen.getByRole("button", { name: "Responder" });
    expect(responder).toBeDisabled();
    expect(responder).toHaveAttribute("title", motivo);

    const encaminhar = screen.getByTestId("email-forward-button");
    expect(encaminhar).toBeDisabled();
    expect(encaminhar).toHaveAttribute("title", motivo);

    const notaInterna = screen.getByRole("button", { name: "Nota interna" });
    expect(notaInterna).toBeDisabled();
    expect(notaInterna).toHaveAttribute("title", motivo);

    const assumir = screen.getByRole("button", { name: "Assumir" });
    expect(assumir).toBeDisabled();
    expect(assumir).toHaveAttribute("title", motivo);
  });
});
