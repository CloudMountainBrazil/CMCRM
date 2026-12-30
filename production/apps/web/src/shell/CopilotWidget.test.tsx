import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { CopilotWidget } from "./CopilotWidget.js";
import type { ShellUser } from "./useSession.js";

/**
 * CMCRM-038 (QA F4, 10/11/2026): a resposta do Copiloto chegava em markdown (negrito, lista)
 * e saía como texto puro — `**texto**`/`- item` visíveis, só o link interno (sintaxe própria,
 * revisão de segurança da Fase 20) já renderizava como `<a>` de verdade. Mesmo harness de
 * router mínimo de `AppBar.test.tsx` (uma rota-raiz que renderiza o componente sob teste),
 * porque o Copiloto usa `Link` do TanStack Router para o link interno.
 */
/** jsdom não implementa `scrollIntoView` — o widget chama no fim da lista de mensagens. */
Element.prototype.scrollIntoView = () => {};

const {
  getCopilotConversationMock,
  createCopilotConversationMock,
  sendCopilotMessageMock,
  clearStoredMock,
  setStoredMock,
} = vi.hoisted(() => ({
  getCopilotConversationMock: vi.fn(),
  createCopilotConversationMock: vi.fn(),
  sendCopilotMessageMock: vi.fn(),
  clearStoredMock: vi.fn(),
  setStoredMock: vi.fn(),
}));

vi.mock("../api/copilot.js", () => ({
  listCopilotConversations: vi.fn().mockResolvedValue([]),
  createCopilotConversation: createCopilotConversationMock,
  getCopilotConversation: getCopilotConversationMock,
  sendCopilotMessage: sendCopilotMessageMock,
  getCopilotRun: vi.fn(),
}));

vi.mock("../api/ai.js", () => ({
  getCustoDeIa: vi.fn(async () => ({ disponivel: true, mensagem: "Pode custar até US$ 0,01." })),
}));
vi.mock("./copilotStorage.js", () => ({
  getStoredCopilotConversationId: vi.fn().mockReturnValue("conv-1"),
  setStoredCopilotConversationId: setStoredMock,
  clearStoredCopilotConversationId: clearStoredMock,
}));

const USUARIO: ShellUser = {
  id: "u1",
  name: "Ana Vendas",
  email: "ana@empresaazul.test",
  role: "member",
  phone: null,
  jobTitle: "Executiva de contas",
  capabilities: ["business.write"],
};

function renderCopilotWidget() {
  function Chrome() {
    return <CopilotWidget user={USUARIO} open onOpenChange={() => {}} />;
  }
  const rootRoute = createRootRoute({ component: Chrome });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  });
  const opportunityRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/opportunities/$opportunityId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, opportunityRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

describe("CopilotWidget — markdown na resposta (CMCRM-038)", () => {
  it("negrito e lista viram <strong>/<ul><li>, e o link interno continua <a> de verdade", async () => {
    getCopilotConversationMock.mockResolvedValue({
      id: "conv-1",
      title: "Resumo de contas",
      messages: [
        {
          id: "m1",
          role: "assistant",
          content:
            "**Empresa QA E2E F4 Alfa (4):**\n- Primeira oportunidade\n- [Ver oportunidade](/app/opportunities/opp-1)\n\n**Outras empresas (3):**\n- Beta\n- Gama",
          createdAt: "2026-11-10T10:00:00.000Z",
        },
      ],
    });

    renderCopilotWidget();

    await waitFor(() => expect(screen.getByTestId("copilot-message-bubble")).toBeInTheDocument());

    const bubble = screen.getByTestId("copilot-message-bubble");
    expect(bubble.textContent).not.toContain("**");
    expect(bubble.querySelectorAll("strong")).toHaveLength(2);
    expect(bubble.querySelector("strong")?.textContent).toBe("Empresa QA E2E F4 Alfa (4):");
    expect(bubble.querySelectorAll("ul")).toHaveLength(2);
    expect(bubble.querySelectorAll("li")).toHaveLength(4);

    const link = bubble.querySelector("a");
    expect(link).not.toBeNull();
    expect(link?.textContent).toBe("Ver oportunidade");
    expect(link?.getAttribute("href")).toBe("/app/opportunities/opp-1");
  });
});

describe("CopilotWidget — Nova conversa", () => {
  it("esvazia o painel e a próxima mensagem cria conversa nova, sem o id antigo", async () => {
    getCopilotConversationMock.mockResolvedValue({
      id: "conv-1",
      title: "Resumo de contas",
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "Histórico antigo",
          createdAt: "2026-11-10T10:00:00.000Z",
        },
      ],
    });
    createCopilotConversationMock.mockResolvedValue({ id: "conv-2" });
    sendCopilotMessageMock.mockResolvedValue({ runId: "run-1" });

    renderCopilotWidget();
    await waitFor(() => expect(screen.getByTestId("copilot-message-bubble")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

    expect(screen.queryByTestId("copilot-message-bubble")).not.toBeInTheDocument();
    expect(clearStoredMock).toHaveBeenCalledWith("u1");

    fireEvent.change(screen.getByPlaceholderText("Escreva uma mensagem…"), {
      target: { value: "Olá de novo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));

    await waitFor(() =>
      expect(sendCopilotMessageMock).toHaveBeenCalledWith("conv-2", "Olá de novo"),
    );
    expect(createCopilotConversationMock).toHaveBeenCalledTimes(1);
    expect(setStoredMock).toHaveBeenCalledWith("u1", "conv-2");
    expect(sendCopilotMessageMock).not.toHaveBeenCalledWith("conv-1", expect.anything());
  });
});
