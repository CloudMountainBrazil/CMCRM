import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CustomEmailConnectionCard } from "./CustomEmailConnectionCard.js";

describe("CustomEmailConnectionCard com o correio em revisão (22/12/2026)", () => {
  it("não promete sincronização nem recebimento, no cartão e no diálogo", async () => {
    const conexao = {
      status: "conectado",
      username: "vendas@exemplo.test",
      imapHost: "imap.exemplo.test",
      smtpHost: "smtp.exemplo.test",
      lastSyncedAt: "2026-12-01T12:00:00Z",
      errorMessage: null,
    };
    render(
      <CustomEmailConnectionCard
        title="Meu e-mail"
        description="Envio"
        getConnection={vi.fn().mockResolvedValue(conexao)}
        saveConnection={vi.fn()}
        disconnectConnection={vi.fn()}
      />,
    );
    expect(await screen.findByText(/vendas@exemplo\.test/)).toBeInTheDocument();
    expect(screen.queryByText(/Última sincronização/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Editar" }));
    expect(await screen.findByText("IMAP (leitura em revisão)")).toBeInTheDocument();
    expect(screen.getByText(/não lê a sua caixa/)).toBeInTheDocument();
  });
});
