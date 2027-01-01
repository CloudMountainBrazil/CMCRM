import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AvisoDeEspera } from "./AvisoDeEspera.js";

/** LOTE16 (PAR-TELA-G): CMPCP fora, dito em português com a hora e o que fazer. */
describe("AvisoDeEspera", () => {
  it("diz que está guardado, a hora da próxima tentativa e o botão", () => {
    const em = new Date(Date.now() + 5 * 60_000).toISOString();
    render(<AvisoDeEspera oQue="demanda" botao="Reenviar" em={em} />);
    const aviso = screen.getByTestId("cmpcp-sem-resposta");
    expect(aviso).toHaveTextContent("O CMPCP não respondeu. O envio está guardado");
    expect(aviso).toHaveTextContent(/às \d{2}:\d{2}/);
    expect(aviso).toHaveTextContent("use o botão “Reenviar”");
  });

  it("a mesma frase na mensagem; sem hora vira 'em instantes'", () => {
    render(<AvisoDeEspera oQue="mensagem" botao="Tentar de novo" em={null} />);
    expect(screen.getByTestId("cmpcp-sem-resposta")).toHaveTextContent(
      "A mensagem está guardada e o sistema tenta de novo sozinho, em instantes.",
    );
  });
});
