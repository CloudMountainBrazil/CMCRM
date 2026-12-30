import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminAiActionsPage } from "./AdminAiActionsPage.js";
import { DedupSection } from "./AdminDuplicatesPage.js";
import { AdminDataRetentionPage } from "./AdminDataRetentionPage.js";

const api = vi.hoisted(() => ({
  undoAiAction: vi.fn().mockResolvedValue({}),
  undoEntityMerge: vi.fn().mockResolvedValue({ ok: true }),
  upsertRetentionPolicy: vi.fn().mockResolvedValue({}),
  previaDoPrazo: vi.fn().mockResolvedValue({ quantidade: 37, antesDe: "2026-11-25T12:00:00Z" }),
  rejectDataSubjectRequest: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../api/ai-actions.js", () => ({
  undoAiAction: api.undoAiAction,
  listUndoableAiActions: vi.fn().mockResolvedValue([
    {
      id: "a1",
      actionType: "create_task",
      entityTable: "tasks",
      entityId: "t1",
      undoPayload: { taskId: "t1" },
      performedByUserName: "Ana",
      createdAt: "2026-12-20T12:00:00Z",
    },
  ]),
}));
vi.mock("../../api/dedup.js", () => ({
  undoEntityMerge: api.undoEntityMerge,
  listCompanyDedupCandidates: vi.fn().mockResolvedValue([]),
  listPersonDedupCandidates: vi.fn().mockResolvedValue([]),
  getCompanyMergePreview: vi.fn(),
  getPersonMergePreview: vi.fn(),
  mergeCompanies: vi.fn(),
  mergePeople: vi.fn(),
  listRecentMerges: vi.fn().mockResolvedValue([
    {
      mergeId: "m1",
      entityTable: "companies",
      vencedora: "Alfa",
      perdedora: "Alpha",
      em: "2026-12-20T12:00:00Z",
    },
  ]),
}));
vi.mock("../../api/users-teams.js", () => ({ listUsers: vi.fn().mockResolvedValue([]) }));
vi.mock("../../api/privacy.js", () => ({
  upsertRetentionPolicy: api.upsertRetentionPolicy,
  previaDoPrazo: api.previaDoPrazo,
  rejectDataSubjectRequest: api.rejectDataSubjectRequest,
  runRetentionSweep: vi.fn(),
  listarTrocasDeTexto: vi.fn().mockResolvedValue([]),
  listarDemandasRetidas: vi.fn().mockResolvedValue([]),
  listarPedidosDoPreVendas: vi.fn().mockResolvedValue({ requests: [], undelivered: [] }),
  continuarTrocaDeTexto: vi.fn(),
  descartarDemandaRetida: vi.fn(),
  executeDataSubjectRequest: vi.fn(),
  downloadTenantExport: vi.fn(),
  listRetentionPolicies: vi.fn().mockResolvedValue([
    {
      dataType: "communications",
      label: "Comunicações",
      description: "",
      retentionDays: 365,
      enabled: false,
    },
    {
      dataType: "documents",
      label: "Documentos",
      description: "",
      retentionDays: 90,
      enabled: true,
    },
  ]),
  listDataSubjectRequests: vi.fn().mockResolvedValue([
    {
      id: "p1",
      kind: "acesso",
      subjectType: "pessoa",
      subjectLabel: "Titular Fictício",
      status: "pendente",
      createdAt: "2026-12-20T12:00:00Z",
      executedAt: null,
    },
  ]),
}));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("./DataSubjectRequestDialog.js", () => ({ RegisterDataSubjectRequestDialog: () => null }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

describe("primeiro toque não muda nem apaga dado", () => {
  it("desfazer ação da IA diz o que volta e o que não volta", async () => {
    const user = userEvent.setup();
    render(<AdminAiActionsPage />);
    await user.click(await screen.findByRole("button", { name: "Desfazer" }));
    expect(api.undoAiAction).not.toHaveBeenCalled();
    const popup = await screen.findByRole("dialog");
    expect(popup).toHaveTextContent("A tarefa criada pela IA é apagada");
    expect(popup).toHaveTextContent("não voltam");
    await user.click(within(popup).getByRole("button", { name: "Desfazer" }));
    expect(api.undoAiAction).toHaveBeenCalledWith("a1");
  });

  it("desfazer uma mesclagem pede confirmação", async () => {
    const user = userEvent.setup();
    render(<DedupSection entityTable="companies" noun="empresa" />);
    await user.click(await screen.findByRole("button", { name: "Desfazer" }));
    expect(api.undoEntityMerge).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toHaveTextContent("Alpha");
  });

  it("salvar prazo diz quantos passariam a sair e não liga a política", async () => {
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await screen.findByLabelText("Prazo de retenção de Comunicações");
    await user.click(screen.getAllByRole("button", { name: "Salvar prazo" })[0]!);
    const popup = await screen.findByRole("dialog");
    expect(popup).toHaveTextContent("37 registro(s)");
    expect(popup).toHaveTextContent("desligada");
    expect(api.previaDoPrazo).toHaveBeenCalledWith("communications", 365);
    expect(api.upsertRetentionPolicy).not.toHaveBeenCalled();
    await user.click(within(popup).getByRole("button", { name: "Salvar prazo" }));
    expect(api.upsertRetentionPolicy).toHaveBeenCalledWith("communications", {
      retentionDays: 365,
      enabled: false,
    });
  });

  it("desligar a política e recusar pedido pedem confirmação", async () => {
    api.upsertRetentionPolicy.mockClear();
    const user = userEvent.setup();
    render(<AdminDataRetentionPage />);
    await user.click(await screen.findByRole("button", { name: "Desligar" }));
    expect(api.upsertRetentionPolicy).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }),
    );
    await user.click(screen.getByRole("tab", { name: /Pedidos de titular/ }));
    await user.click(screen.getByRole("button", { name: "Recusar" }));
    expect(api.rejectDataSubjectRequest).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toHaveTextContent("Titular Fictício");
  });
});
