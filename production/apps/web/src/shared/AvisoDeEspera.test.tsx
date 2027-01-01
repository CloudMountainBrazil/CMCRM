import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AvisoDeEspera } from "./AvisoDeEspera.js";

/** LOTE16 (PAR-TELA-G): CMPCP fora, dito em português com a hora. */
describe("AvisoDeEspera", () => {
  it("diz que está guardada e a hora da próxima tentativa", () => {
    const em = new Date(Date.now() + 5 * 60_000).toISOString();
    render(<AvisoDeEspera em={em} />);
    const aviso = screen.getByTestId("cmpcp-sem-resposta");
    expect(aviso).toHaveTextContent("O CMPCP não respondeu. A mensagem está guardada");
    expect(aviso).toHaveTextContent(/às \d{2}:\d{2}/);
  });

  it("sem hora vira 'em instantes'", () => {
    render(<AvisoDeEspera em={null} />);
    expect(screen.getByTestId("cmpcp-sem-resposta")).toHaveTextContent(
      "A mensagem está guardada e o sistema tenta de novo sozinho, em instantes.",
    );
  });
});
