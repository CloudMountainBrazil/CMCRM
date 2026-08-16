import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { InlineError } from "./InlineError.js";

describe("InlineError", () => {
  it("renderiza a mensagem com role=alert (variant texto, padrão)", () => {
    render(<InlineError message="Falha ao salvar." />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Falha ao salvar.");
    expect(alert.tagName).toBe("P");
  });

  it("variant banner renderiza como bloco com borda/fundo + ícone, mesma mensagem", () => {
    render(<InlineError message="Não foi possível carregar." variant="banner" />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("⚠Não foi possível carregar.");
    expect(alert.tagName).toBe("DIV");
    expect(alert.className).toContain("border-danger");
  });
});
