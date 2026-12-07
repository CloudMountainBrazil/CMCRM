import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PipelineFunnelChart } from "./ui.js";

const etapas = ["Novo", "Qualificado", "Proposta", "Negociação", "Ganha"].map((label, i) => ({
  key: label,
  label,
  value: 2_175_000 - i * 400_000,
}));

describe("PipelineFunnelChart a 390 px (HML58 D9)", () => {
  it("rola dentro do próprio cartão e tem piso de largura, sem estourar a página", () => {
    render(<PipelineFunnelChart stages={etapas} />);
    const rolagem = screen.getByTestId("funil-rolagem");
    expect(rolagem.className).toContain("overflow-x-auto");
    expect(rolagem.className).toContain("w-full");
    expect(rolagem.firstElementChild?.className).toContain("min-w-[40rem]");
  });
});
