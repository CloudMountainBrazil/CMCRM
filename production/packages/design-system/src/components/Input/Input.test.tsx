import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Input } from "./Input";
import { Field } from "./Field";

describe("Input", () => {
  it("renderiza um campo de texto associado ao label do Field", () => {
    render(
      <Field label="Nome da oportunidade" htmlFor="nome">
        <Input id="nome" defaultValue="Expansão Data Center" />
      </Field>,
    );
    expect(screen.getByLabelText("Nome da oportunidade")).toHaveProperty(
      "value",
      "Expansão Data Center",
    );
  });

  it("aplica a borda de erro quando error é passado", () => {
    render(<Input error data-testid="input-erro" />);
    expect(screen.getByTestId("input-erro").className).toContain("border-danger");
  });
});
