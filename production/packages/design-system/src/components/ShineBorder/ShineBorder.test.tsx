import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShineBorder } from "./ShineBorder";

describe("ShineBorder", () => {
  it("renderiza como overlay absoluto decorativo, sem interceptar clique (pointer-events-none)", () => {
    render(<ShineBorder data-testid="shine" shineColor="var(--success)" />);
    const el = screen.getByTestId("shine");
    expect(el.className).toContain("pointer-events-none");
    expect(el.className).toContain("absolute");
  });

  it("aceita um array de cores e monta o gradiente com todas elas", () => {
    render(<ShineBorder data-testid="shine" shineColor={["#A07CFE", "#FE8FB5", "#FFBE7B"]} />);
    const el = screen.getByTestId("shine");
    // jsdom normaliza hex para rgb() no CSSOM — checa as 3 cores convertidas, não o literal hex.
    expect(el.style.backgroundImage).toContain("rgb(160, 124, 254)");
    expect(el.style.backgroundImage).toContain("rgb(254, 143, 181)");
    expect(el.style.backgroundImage).toContain("rgb(255, 190, 123)");
  });

  it("aplica borderWidth/duration como variáveis CSS reais", () => {
    render(
      <ShineBorder data-testid="shine" borderWidth={2} duration={8} shineColor="var(--danger)" />,
    );
    const el = screen.getByTestId("shine");
    expect(el.style.getPropertyValue("--border-width")).toBe("2px");
    expect(el.style.getPropertyValue("--duration")).toBe("8s");
  });
});
