import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExportacaoCard } from "./ExportacaoCard.js";
import {
  baixarExportacao,
  cancelarExportacao,
  pedirExportacao,
  ultimaExportacao,
  type ExportacaoDto,
} from "../../api/privacy.js";

vi.mock("../../api/privacy.js", () => ({
  baixarExportacao: vi.fn(),
  cancelarExportacao: vi.fn(),
  pedirExportacao: vi.fn(),
  ultimaExportacao: vi.fn(),
}));

const base: ExportacaoDto = {
  id: "e1",
  status: "preparando",
  pedidoPor: "Ana",
  pedidoEm: "2026-12-25T12:00:00Z",
  terminadoEm: null,
  disponivelAte: null,
  registros: null,
  tamanhoBytes: null,
};

beforeEach(() => vi.clearAllMocks());

describe("Exportação da organização", () => {
  it("só pede depois de confirmar, mostra que está preparando e deixa cancelar", async () => {
    vi.mocked(ultimaExportacao).mockResolvedValue({ exportacao: null });
    vi.mocked(pedirExportacao).mockResolvedValue({ exportacao: base });
    vi.mocked(cancelarExportacao).mockResolvedValue({
      exportacao: { ...base, status: "cancelado" },
    });
    const user = userEvent.setup();
    render(<ExportacaoCard />);
    await user.click(screen.getByRole("button", { name: "Exportar dados da organização" }));
    expect(pedirExportacao).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Preparar arquivo" }),
    );
    expect(await screen.findByText(/Preparando o arquivo/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancelar exportação" }));
    expect(cancelarExportacao).toHaveBeenCalledWith("e1");
    expect(await screen.findByText(/Exportação cancelada/)).toBeInTheDocument();
  });

  it("oferece o arquivo pronto, com o prazo", async () => {
    vi.mocked(ultimaExportacao).mockResolvedValue({
      exportacao: {
        ...base,
        status: "pronto",
        registros: 170000,
        tamanhoBytes: 5 * 1_048_576,
        disponivelAte: "2026-12-26T12:00:00Z",
      },
    });
    render(<ExportacaoCard />);
    expect(await screen.findByRole("button", { name: "Baixar arquivo" })).toBeInTheDocument();
    expect(screen.getByTestId("situacao-da-exportacao").textContent).toContain("disponível até");
    expect(baixarExportacao).not.toHaveBeenCalled();
  });
});
