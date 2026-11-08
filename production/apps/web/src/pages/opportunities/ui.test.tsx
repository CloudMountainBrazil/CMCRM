import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Dialog } from "./ui.js";

/**
 * U-CRMA-16 (achado CMCRM-016): nenhum shell de diálogo em pages/<x>/ui.tsx declarava
 * role="dialog"/aria-modal explícitos (o Radix só marca role="dialog" por padrão, nunca
 * aria-modal) — mesmo achado e mesma correção já feitos em CommandMenu.test.tsx.
 */
describe("Dialog (pages/opportunities/ui.tsx)", () => {
  it("abre marcado como diálogo modal", () => {
    render(
      <Dialog open={true} onOpenChange={() => {}} title="Ficha de pré-vendas">
        <p>conteúdo</p>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });
});
