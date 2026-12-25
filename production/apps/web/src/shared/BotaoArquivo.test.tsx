import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BotaoArquivo } from "./BotaoArquivo.js";

describe("campo de arquivo em português", () => {
  it("não depende do texto do navegador e mostra o nome escolhido", () => {
    const aoMudar = vi.fn();
    render(<BotaoArquivo aria-label="Gravação" onChange={aoMudar} />);
    expect(screen.getByText("Nenhum arquivo escolhido")).toBeInTheDocument();
    const campo = screen.getByLabelText("Gravação");
    expect(campo.className).toContain("sr-only");
    fireEvent.change(campo, { target: { files: [new File(["x"], "reuniao.mp3")] } });
    expect(screen.getByText("reuniao.mp3")).toBeInTheDocument();
    expect(aoMudar).toHaveBeenCalledTimes(1);
  });
});
