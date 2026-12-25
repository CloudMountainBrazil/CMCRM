import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { definirUsuarioDaSessao } from "../../shared/permissao.js";

/**
 * CRM-L5 (item 2): a tarefa passa a poder ter título e descrição editados pela tela, com a mesma
 * permissão de concluir e arquivar (`business.write`). Quem só lê não vê "Editar".
 */
const tarefa = {
  id: "t1",
  title: "Ligar para a Acme",
  description: "Confirmar o orçamento",
  assigneeUserId: "u1",
  assigneeUserName: "Ana",
  priority: "media",
  dueAt: null,
  status: "aberta",
  companyId: null,
  companyName: null,
  opportunityId: null,
  opportunityName: null,
  personId: null,
  personName: null,
  origin: "manual",
  createdByUserId: "u1",
  completedAt: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  archivedAt: null,
};

const updateTask = vi.fn();
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => vi.fn() };
});
vi.mock("../../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return { ...actual, useShellData: () => ({ user: { role: "member" }, organization: null }) };
});
vi.mock("../../api/users-teams.js", () => ({ listUsers: () => Promise.resolve([]) }));
vi.mock("../../api/tasks.js", () => ({
  listTasks: () => Promise.resolve([tarefa]),
  getTaskScope: () => Promise.resolve({ scope: "carteira" }),
  updateTask: (...args: unknown[]) => updateTask(...args),
  completeTask: vi.fn(),
  bulkUpdateTasks: vi.fn(),
  createTask: vi.fn(),
}));
vi.mock("../../api/companies.js", () => ({ listCompanies: () => Promise.resolve([]) }));
vi.mock("../../api/opportunities.js", () => ({ listOpportunities: () => Promise.resolve([]) }));
vi.mock("../../api/people.js", () => ({ listPeople: () => Promise.resolve([]) }));

const { TasksPage } = await import("./TasksPage.js");

beforeEach(() => {
  updateTask.mockReset();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("TasksPage — editar título e descrição (CRM-L5)", () => {
  it("quem escreve edita o texto pela tela e a lista mostra o texto novo", async () => {
    definirUsuarioDaSessao({ role: "member", capabilities: ["business.write"] } as never);
    updateTask.mockResolvedValue({
      ...tarefa,
      title: "Ligar para a Acme hoje",
      description: "Fechar o orçamento de dezembro",
    });
    render(<TasksPage />);
    const editar = await screen.findByRole("button", { name: "Editar" });
    expect(editar).toHaveAttribute("aria-description", tarefa.title);
    fireEvent.click(editar);

    fireEvent.change(screen.getByLabelText("Título"), {
      target: { value: "Ligar para a Acme hoje" },
    });
    fireEvent.change(screen.getByLabelText("Descrição (opcional)"), {
      target: { value: "Fechar o orçamento de dezembro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith("t1", {
        title: "Ligar para a Acme hoje",
        description: "Fechar o orçamento de dezembro",
      }),
    );
    expect(await screen.findByText("Fechar o orçamento de dezembro")).toBeTruthy();
    expect(screen.getByText("Tarefa atualizada.")).toBeTruthy();
  });

  it("o prazo muda pela tela e vai ao servidor no meio-dia do negócio", async () => {
    definirUsuarioDaSessao({ role: "member", capabilities: ["business.write"] } as never);
    updateTask.mockResolvedValue({ ...tarefa, dueAt: "2027-01-15T15:00:00.000Z" });
    render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Prazo (opcional)"), {
      target: { value: "2027-01-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith("t1", {
        title: "Ligar para a Acme",
        description: "Confirmar o orçamento",
        dueAt: "2027-01-15T15:00:00.000Z",
      }),
    );
  });

  it("título vazio não envia; Visualizador não vê Editar", async () => {
    definirUsuarioDaSessao({ role: "member", capabilities: ["business.write"] } as never);
    const { unmount } = render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Informe o título.")).toBeTruthy();
    expect(updateTask).not.toHaveBeenCalled();
    unmount();

    definirUsuarioDaSessao({ role: "member", capabilities: ["reports.view"] } as never);
    render(<TasksPage />);
    await screen.findByText("Ligar para a Acme");
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
  });
});
