import { afterEach, describe, expect, it, vi } from "vitest";
import { generateRequestId } from "./trace-propagation.js";

/**
 * Instalação real por IP em HTTP puro (não contexto seguro): `crypto.randomUUID` não
 * existe nesse caso e a chamada direta derrubava a tela inteira (`TypeError:
 * crypto.randomUUID is not a function`, medido no navegador em `http://192.168.3.190:4273/`).
 * Estes testes provam o fallback sem depender de TLS de verdade -- removem o método do
 * `crypto` global, do jeito que ele já vem ausente em contexto não seguro.
 */
describe("generateRequestId", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sem crypto.randomUUID (contexto não seguro), ainda devolve um id válido e não lança", () => {
    const original = crypto.randomUUID;
    // `randomUUID` vem do protótipo em alguns ambientes (jsdom) -- `delete` não alcança;
    // sombreamos com uma própria da instância, do jeito que sumiria em contexto não seguro.
    Object.defineProperty(crypto, "randomUUID", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    let id = "";
    expect(() => {
      id = generateRequestId();
    }).not.toThrow();
    expect(id).toMatch(/^[0-9a-f]{32}$/);

    Object.defineProperty(crypto, "randomUUID", {
      value: original,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  });

  it("com crypto.randomUUID presente, continua sendo ele quem gera o id", () => {
    const spy = vi.spyOn(crypto, "randomUUID");

    const id = generateRequestId();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(id).toBe(spy.mock.results[0]!.value);
  });
});
