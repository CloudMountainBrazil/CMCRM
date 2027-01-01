import { describe, expect, it } from "vitest";
import { linkDoPar } from "../src/par-link.js";

const PUBLICO = "https://cmpcp.exemplo.ts.net";

describe("T2: o link do CMPCP nunca sai como endereço de rede interna", () => {
  it.each([
    "https://192.168.3.166/propostas/1?v=2#x",
    "https://10.0.0.5/propostas/1?v=2#x",
    "http://localhost:3000/propostas/1?v=2#x",
    "https://172.20.1.1/propostas/1?v=2#x",
    "https://100.109.32.59/propostas/1?v=2#x",
    "https://presales-dev-01/propostas/1?v=2#x",
    "https://[fd00::1]/propostas/1?v=2#x",
  ])("%s vira o endereço público do par", (link) => {
    expect(linkDoPar(link, PUBLICO)).toBe(`${PUBLICO}/propostas/1?v=2#x`);
  });
  it("endereço público passa como veio", () => {
    expect(linkDoPar("https://outro.exemplo.com/p/1", PUBLICO)).toBe(
      "https://outro.exemplo.com/p/1",
    );
  });
  it.each([
    [null, PUBLICO],
    ["javascript:alert(1)", PUBLICO],
    ["nao é link", PUBLICO],
    ["https://192.168.3.166/p", ""],
    ["https://192.168.3.166/p", "https://192.168.3.1"],
  ])("%s com base %s: sem link", (link, base) => {
    expect(linkDoPar(link, base)).toBeNull();
  });
});
