import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CommandMenu } from "./CommandMenu.js";

/**
 * Fase 5 item (c), alinhamento com o produto irmão (CMSaaS, decisão do dono, 11/10/2026): a
 * paleta que a lupa abre já existia e já funcionava, não teve a função de busca tocada — só
 * ganhou `role="dialog"` e `aria-modal="true"` explícitos. Único item afirmativo: a paleta
 * continua aberta, no lugar certo (`aria-label="Busca e comandos"`), e agora com os dois
 * atributos de acessibilidade do produto irmão.
 */
describe("CommandMenu", () => {
  it("abre marcada como diálogo modal, sem perder a busca", () => {
    render(<CommandMenu open={true} onOpenChange={() => {}} />);

    const paleta = screen.getByLabelText("Busca e comandos");
    expect(paleta).toHaveAttribute("role", "dialog");
    expect(paleta).toHaveAttribute("aria-modal", "true");
    expect(paleta.className).toContain("max-w-[520px]");
  });
});
