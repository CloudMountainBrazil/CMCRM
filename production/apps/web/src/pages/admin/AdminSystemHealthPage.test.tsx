import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "../../api/client.js";

const { getHardwareHistoryMock } = vi.hoisted(() => ({
  getHardwareHistoryMock: vi.fn(),
}));

vi.mock("../../api/system-health.js", () => ({
  getHardwareHistory: getHardwareHistoryMock,
}));

/**
 * `AdminLayout` real precisa de `useShellData`/`usePageChrome` (contexto do shell) só para
 * montar o cabeçalho — sem ganho de cobertura aqui, mesmo raciocínio do `DedupSection` em
 * `AdminDuplicatesPage.test.tsx`. Passthrough simples: só repassa `children`.
 */
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminSystemHealthPage } = await import("./AdminSystemHealthPage.js");

/**
 * CMCRM-F4-R2-002 (QA F4, reteste R2): GET /system-health/hardware 403 mostrava o aviso de
 * acesso negado E os 4 cartões (CPU/Memória/Disco/Serviços) em "Sem leitura ainda" embaixo —
 * confundia "não tenho acesso" com "tenho acesso, mas ainda não há leitura". Esperado: só o
 * aviso.
 */
describe("AdminSystemHealthPage — acesso negado (CMCRM-F4-R2-002)", () => {
  beforeEach(() => {
    getHardwareHistoryMock.mockReset();
  });

  it("403 mostra só o aviso de acesso negado, sem os cartões de CPU/Memória/Disco/Serviços", async () => {
    getHardwareHistoryMock.mockRejectedValue(new ApiError(403, "Forbidden resource"));

    render(<AdminSystemHealthPage />);

    await waitFor(() =>
      expect(screen.getByText("Você não tem acesso à saúde do sistema.")).toBeInTheDocument(),
    );

    expect(screen.queryByText("CPU")).not.toBeInTheDocument();
    expect(screen.queryByText("Memória")).not.toBeInTheDocument();
    expect(screen.queryByText("Disco")).not.toBeInTheDocument();
    expect(screen.queryByText("Serviços")).not.toBeInTheDocument();
    expect(screen.queryByText("Sem leitura ainda.")).not.toBeInTheDocument();
  });

  it("outra falha (não 403) continua mostrando o aviso de erro junto dos cartões", async () => {
    getHardwareHistoryMock.mockRejectedValue(new ApiError(500, "Internal server error"));

    render(<AdminSystemHealthPage />);

    await waitFor(() =>
      expect(screen.getByText("Não foi possível carregar a saúde do sistema.")).toBeInTheDocument(),
    );

    expect(screen.getByText("CPU")).toBeInTheDocument();
    expect(screen.getByText("Serviços")).toBeInTheDocument();
  });

  it("leitura normal mostra os 4 cartões, sem aviso", async () => {
    getHardwareHistoryMock.mockResolvedValue({
      pontos: [
        {
          medido_em: new Date().toISOString(),
          cpu_load_percent: 42,
          memory_used_mb: 4096,
          total_memory_mb: 8192,
          disk_used_mb: 10_000,
          disk_total_mb: 20_000,
          servicos: [],
        },
      ],
    });

    render(<AdminSystemHealthPage />);

    await waitFor(() => expect(screen.getByText("CPU")).toBeInTheDocument());
    expect(screen.queryByText(/não tem acesso/)).not.toBeInTheDocument();
  });
});
