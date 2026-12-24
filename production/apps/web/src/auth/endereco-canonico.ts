import type { EntradaUnica } from "./sessao.js";

/**
 * Para onde levar quem abriu a tela por outro nome da instalação, ou `null` para ficar. Com a janela
 * de emergência aberta não se sai do lugar: a senha local vale em qualquer nome.
 */
export function enderecoCanonico(entrada: EntradaUnica | null, atual: URL): string | null {
  if (entrada?.mode !== "redirect" || entrada.emergencia || !entrada.origem) return null;
  const destino = new URL(entrada.origem);
  if (destino.protocol !== "https:" && destino.protocol !== "http:") return null;
  if (destino.origin === atual.origin) return null;
  return destino.origin + atual.pathname + atual.search + atual.hash;
}
