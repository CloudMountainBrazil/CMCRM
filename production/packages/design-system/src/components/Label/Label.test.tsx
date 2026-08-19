import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Label } from "./Label";
import { Input } from "../Input/Input";

describe("Label", () => {
  it("associa o texto ao campo via htmlFor/id", () => {
    render(
      <div>
        <Label htmlFor="titulo">Título</Label>
        <Input id="titulo" defaultValue="Reunião de kickoff" />
      </div>,
    );
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Reunião de kickoff");
  });
});
