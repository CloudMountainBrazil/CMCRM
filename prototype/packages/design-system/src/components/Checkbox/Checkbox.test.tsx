import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Checkbox } from "./Checkbox";

describe("Checkbox", () => {
  it("alterna de desmarcado para marcado ao clicar (não-controlado)", async () => {
    const user = userEvent.setup();
    render(<Checkbox id="aceite" defaultChecked={false} />);
    const input = screen.getByRole("checkbox") as HTMLInputElement;
    expect(input.checked).toBe(false);
    await user.click(input);
    expect(input.checked).toBe(true);
  });

  it("continua acessível por teclado (input não usa display:none)", () => {
    render(<Checkbox id="aceite-teclado" />);
    const input = screen.getByRole("checkbox") as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  it("associa o input ao label externo via id/htmlFor", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Checkbox id="newsletter" />
        <label htmlFor="newsletter">Receber novidades</label>
      </div>,
    );
    const input = screen.getByLabelText("Receber novidades") as HTMLInputElement;
    expect(input.checked).toBe(false);
    await user.click(input);
    expect(input.checked).toBe(true);
  });

  it("não alterna quando desabilitado", async () => {
    const user = userEvent.setup();
    render(<Checkbox id="bloqueado" disabled />);
    const input = screen.getByRole("checkbox") as HTMLInputElement;
    await user.click(input);
    expect(input.checked).toBe(false);
  });
});
