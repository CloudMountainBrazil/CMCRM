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
