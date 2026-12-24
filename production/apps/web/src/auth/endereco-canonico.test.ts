import { describe, expect, it } from "vitest";
import { enderecoCanonico } from "./endereco-canonico.js";

const origem = "https://cmcrm.exemplo.lan:9445";
const fora = new URL("https://cmcrm.exemplo.ts.net/login?return_to=%2Fleads");

describe("enderecoCanonico", () => {
  it("aberta por outro nome: vai ao canônico, mantendo caminho e busca", () => {
    expect(enderecoCanonico({ mode: "redirect", origem }, fora)).toBe(
      `${origem}/login?return_to=%2Fleads`,
    );
  });

  it("fica onde está: já no canônico, emergência, indisponível, sem origem ou protocolo estranho", () => {
    const dentro = new URL(`${origem}/login`);
    expect(enderecoCanonico({ mode: "redirect", origem }, dentro)).toBeNull();
    expect(enderecoCanonico({ mode: "redirect", origem, emergencia: true }, fora)).toBeNull();
    expect(enderecoCanonico({ mode: "unavailable" }, fora)).toBeNull();
    expect(enderecoCanonico({ mode: "redirect" }, fora)).toBeNull();
    expect(enderecoCanonico({ mode: "redirect", origem: "javascript:alert(1)" }, fora)).toBeNull();
    expect(enderecoCanonico(null, fora)).toBeNull();
  });
});
