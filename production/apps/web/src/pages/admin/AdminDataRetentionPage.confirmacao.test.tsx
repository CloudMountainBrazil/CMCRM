import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminDataRetentionPage } from "./AdminDataRetentionPage.js";
import { ApiError } from "../../api/client.js";

const api = vi.hoisted(() => ({
  runRetentionSweep: vi.fn(),
  executeDataSubjectRequest: vi.fn(),
  previaDoExpurgo: vi.fn(),
  previaDoPrazo: vi.fn().mockResolvedValue({ quantidade: 5, antesDe: "2026-11-25T12:00:00Z" }),
  previaDoEsquecimento: vi.fn(),
  getConfirmacao: vi.fn(),
}));

const lista = vi.hoisted(() => vi.fn());
const politicas = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock("../../api/privacy.js", () => ({
  ...api,
  listRetentionPolicies: politicas,
  listarTrocasDeTexto: vi.fn().mockResolvedValue([]),
  listarDemandasRetidas: vi.fn().mockResolvedValue([]),
  listarPedidosDoPreVendas: vi.fn().mockResolvedValue({ requests: [], undelivered: [] }),
  listDataSubjectRequests: lista.mockResolvedValue([
    {
      id: "p1",
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: "s1",
      subjectLabel: "Titular Fictício",
      status: "pendente",
      notes: null,
      result: null,
      executedAt: null,
      createdAt: "2026-12-20T12:00:00Z",
      requestedByName: "Admin",
    },
  ]),
  upsertRetentionPolicy: vi.fn(),
  rejectDataSubjectRequest: vi.fn(),
  downloadTenantExport: vi.fn(),
  prepararArquivoDoTitular: vi.fn(),
  registrarEntrega: vi.fn(),
}));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("./DataSubjectRequestDialog.js", () => ({
  RegisterDataSubjectRequestDialog: () => null,
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

describe("expurgo e esquecimento pedem confirmação", () => {
  it("encurtar o prazo de uma política ligada pede confirmação antes de salvar", async () => {
    politicas.mockResolvedValueOnce([
      { dataType: "communications", label: "Comunicações", retentionDays: 365, enabled: true },
    ]);
    const { upsertRetentionPolicy } = await import("../../api/privacy.js");
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    const prazo = await screen.findByLabelText("Prazo de retenção de Comunicações");
    await user.clear(prazo);
    await user.type(prazo, "30");
    await user.click(screen.getByRole("button", { name: "Salvar prazo" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Encurtar o prazo de Comunicações");
    expect(upsertRetentionPolicy).not.toHaveBeenCalled();
  });

  it("conversa sem prazo definido: campo vazio, desligada e nada ativa sem número", async () => {
    politicas.mockResolvedValueOnce([
      {
        dataType: "team_letters",
        label: "Mensagens da equipe",
        retentionDays: null,
        enabled: false,
      },
    ]);
    const { upsertRetentionPolicy } = await import("../../api/privacy.js");
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    const prazo = await screen.findByLabelText("Prazo de retenção de Mensagens da equipe");
    expect(prazo).toHaveValue("");
    expect(screen.getByText("Desligada")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ativar" }));
    expect(await screen.findByText(/Informe o prazo de Mensagens da equipe/)).toBeVisible();
    expect(upsertRetentionPolicy).not.toHaveBeenCalled();
  });

  it("o expurgo mostra a prévia e só executa com a senha", async () => {
    api.getConfirmacao.mockResolvedValue({ modo: "senha", confirmada: false });
    api.previaDoExpurgo.mockResolvedValue({
      tipos: [{ tipo: "communications", rotulo: "Comunicações", prazoDias: 30, quantidade: 2 }],
      total: 2,
    });
    api.runRetentionSweep.mockResolvedValue({
      deletedByType: {},
      storageObjectsDeleted: 0,
      errors: [],
      organizationsScanned: 1,
    });
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await user.click(await screen.findByRole("button", { name: "Executar expurgo agora" }));
    expect(api.runRetentionSweep).not.toHaveBeenCalled();
    const popup = await screen.findByRole("dialog");
    expect(popup).toHaveTextContent("irreversível");
    expect(await within(popup).findByText(/Comunicações, com mais de 30 dias: 2/)).toBeVisible();
    const apagar = within(popup).getByRole("button", { name: "Apagar (irreversível)" });
    expect(apagar).toBeDisabled();
    await user.type(within(popup).getByLabelText(/Sua senha/), "segredo-ficticio");
    await user.click(apagar);
    expect(api.runRetentionSweep).toHaveBeenCalledWith("segredo-ficticio");
  });

  it("o esquecimento diz de quem e não executa com entrada antiga pelo CMIaM", async () => {
    api.getConfirmacao.mockResolvedValue({ modo: "entrada", confirmada: false });
    api.previaDoEsquecimento.mockResolvedValue({
      titular: "Titular Fictício",
      contato: "t@exemplo.invalid",
      elimina: [{ item: "Conversas", quantidade: 1 }],
      anonimiza: [{ item: "Nome no cadastro", quantidade: 1 }],
      guarda: [{ item: "Trilha de auditoria", quantidade: null, motivo: "Não se apaga." }],
    });
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await user.click(await screen.findByRole("tab", { name: /Pedidos de titular/ }));
    await user.click(screen.getByRole("button", { name: "Executar (irreversível)" }));
    expect(api.executeDataSubjectRequest).not.toHaveBeenCalled();
    const popup = await screen.findByRole("dialog");
    expect(await within(popup).findByText("Trilha de auditoria")).toBeVisible();
    expect(popup).toHaveTextContent("entre de novo pelo CMIaM");
    expect(
      within(popup).getByRole("button", { name: "Eliminar e anonimizar (irreversível)" }),
    ).toBeDisabled();
  });

  it("ocultação da trilha que falhou: o pedido pendente continua com Executar", async () => {
    lista.mockResolvedValueOnce([
      {
        id: "p2",
        kind: "esquecimento",
        subjectType: "pessoa",
        subjectId: "s2",
        subjectLabel: "Titular Fictício",
        status: "pendente",
        notes: null,
        result: { textoJobId: null, auditEntityIds: ["s2"] },
        executedAt: null,
        createdAt: "2026-12-20T12:00:00Z",
        requestedByName: "Admin",
      },
    ]);
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await user.click(await screen.findByRole("tab", { name: /Pedidos de titular/ }));
    expect(screen.getByRole("button", { name: "Executar (irreversível)" })).toBeEnabled();
  });

  it("conexão caída não manda repetir, e fechar relê a lista", async () => {
    api.getConfirmacao.mockResolvedValue({ modo: "entrada", confirmada: true });
    api.previaDoEsquecimento.mockResolvedValue({
      titular: "Titular Fictício",
      contato: null,
      elimina: [],
      anonimiza: [],
      guarda: [],
    });
    api.executeDataSubjectRequest.mockRejectedValue(new ApiError(0, "sem resposta"));
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await user.click(await screen.findByRole("tab", { name: /Pedidos de titular/ }));
    await user.click(screen.getByRole("button", { name: "Executar (irreversível)" }));
    const popup = await screen.findByRole("dialog");
    await within(popup).findByText("Titular Fictício");
    await user.click(
      within(popup).getByRole("button", { name: "Eliminar e anonimizar (irreversível)" }),
    );
    expect(await within(popup).findByText(/confira a lista antes de repetir/)).toBeVisible();
    const leituras = lista.mock.calls.length;
    await user.click(within(popup).getByRole("button", { name: "Cancelar" }));
    expect(lista.mock.calls.length).toBeGreaterThan(leituras);
  });
});
