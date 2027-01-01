import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "../../api/client.js";

const api = vi.hoisted(() => ({
  getPlatformOperationsStatus: vi.fn(),
  getCmsaasCredential: vi.fn(),
  getPlatformMessages: vi.fn(),
  getPlatformCommands: vi.fn(),
  getIacacheStatus: vi.fn(),
}));

vi.mock("../../api/platform-operations.js", async (original) => ({
  ...(await original<typeof import("../../api/platform-operations.js")>()),
  ...api,
}));

vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminSubscriptionPage } = await import("./AdminSubscriptionPage.js");

/** CRM-F (G-03): leitura recusada não pode virar "nenhum heartbeat" nem "chave não configurada". */
describe("AdminSubscriptionPage — leitura que falhou", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GET 403 mostra só o banner: sem 'Nenhum heartbeat', sem cartão da chave", async () => {
    api.getPlatformOperationsStatus.mockRejectedValue(new ApiError(403, "Forbidden resource"));
    api.getCmsaasCredential.mockRejectedValue(new ApiError(403, "Forbidden resource"));
    api.getPlatformMessages.mockRejectedValue(new ApiError(403, "Forbidden resource"));
    api.getPlatformCommands.mockRejectedValue(new ApiError(403, "Forbidden resource"));
    api.getIacacheStatus.mockRejectedValue(new ApiError(403, "Forbidden resource"));

    render(<AdminSubscriptionPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Você não tem acesso/);
    await waitFor(() => expect(screen.queryByText(/Nenhum heartbeat/)).toBeNull());
    expect(screen.queryByText(/Não configurada/)).toBeNull();
    expect(screen.queryByText(/Forçar heartbeat/i)).toBeNull();
  });
});

/** LOTE15: o que o CMSaaS manda sem a assinatura exigida é dito na tela, com o sinal ainda bom. */
describe("AdminSubscriptionPage — CMSaaS sem a assinatura exigida", () => {
  beforeEach(() => vi.clearAllMocks());

  const montar = (cmsaas_unsigned: { item: string; reason: string }[]) => {
    api.getPlatformOperationsStatus.mockResolvedValue({
      modules: [],
      license_status: "active",
      license_verified: true,
      last_heartbeat_at: "2027-01-01T10:00:00.000Z",
      last_heartbeat_ok: true,
      last_heartbeat_error: null,
      cmsaas_unsigned,
    });
    api.getCmsaasCredential.mockResolvedValue({ source: "database", last4: "0000" });
    api.getPlatformMessages.mockResolvedValue([]);
    api.getPlatformCommands.mockResolvedValue([]);
    api.getIacacheStatus.mockResolvedValue({ pendentes: 0, mortosTotal: 0, mortos: [] });
    render(<AdminSubscriptionPage />);
  };

  it("diz o que deixou de chegar, quem resolve e que não é o contrato", async () => {
    montar([
      { item: "comandos", reason: "ausente" },
      { item: "notas", reason: "ausente" },
    ]);
    const aviso = await screen.findByTestId("cmsaas-sem-assinatura");
    expect(aviso).toHaveTextContent("Quem resolve é a CloudMountain");
    expect(aviso).toHaveTextContent("não é sobre pagamento nem sobre o contrato");
    expect(aviso).not.toHaveTextContent(/assinatura/i);
    expect(aviso).toHaveTextContent("Os pedidos remotos");
    expect(aviso).toHaveTextContent("As notas da versão nova não aparecem");
    expect(aviso).not.toHaveTextContent("mensagens da CloudMountain");
  });

  it("nada faltando, nenhum aviso", async () => {
    montar([]);
    await screen.findByText(/Conexão com o CMSaaS/);
    expect(screen.queryByTestId("cmsaas-sem-assinatura")).toBeNull();
  });
});
