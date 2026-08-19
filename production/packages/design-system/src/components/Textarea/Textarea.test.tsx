import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Textarea } from "./Textarea";

describe("Textarea", () => {
  it("renderiza com o valor informado", () => {
    render(<Textarea aria-label="Descrição" defaultValue="Texto de exemplo" />);
    expect(screen.getByLabelText("Descrição")).toHaveProperty("value", "Texto de exemplo");
  });

  it("aplica a borda de erro quando error é passado", () => {
    render(<Textarea error data-testid="textarea-erro" />);
    expect(screen.getByTestId("textarea-erro").className).toContain("border-danger");
  });
});
