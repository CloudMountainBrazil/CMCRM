import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "./Button";

describe("Button", () => {
  it("renderiza o texto e responde por role button", () => {
    render(<Button>Aprovar</Button>);
    expect(screen.getByRole("button", { name: "Aprovar" })).toBeTruthy();
  });

  it("aplica a classe do variant informado", () => {
    render(<Button variant="danger">Rejeitar</Button>);
    const button = screen.getByRole("button", { name: "Rejeitar" });
    expect(button.className).toContain("text-danger");
  });

  it("fica desabilitado quando disabled é passado", () => {
    render(<Button disabled>Enviando…</Button>);
    expect(screen.getByRole("button", { name: "Enviando…" })).toHaveProperty("disabled", true);
  });
});
