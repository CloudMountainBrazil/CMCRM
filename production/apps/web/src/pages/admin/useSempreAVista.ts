import { useEffect, type RefObject } from "react";

/**
 * Mantém o item aberto à vista numa faixa que rola de lado (abas e pastilhas a 390 px). Rolar uma
 * vez ao montar não basta: a página ainda muda de largura depois (casca, fonte), e o item volta a
 * ficar fora. Por isso reposiciona a cada mudança de tamanho da faixa ou dos itens, e rola só a faixa, para não puxar a rolagem vertical da página.
 */
export function useSempreAVista(item: RefObject<HTMLElement | null>, chave: unknown) {
  useEffect(() => {
    const ativo = item.current;
    const faixa = ativo?.parentElement;
    if (!ativo || !faixa) return;
    const mostrar = () => {
      const a = ativo.getBoundingClientRect();
      const f = faixa.getBoundingClientRect();
      let sobra = 0;
      if (a.left < f.left) sobra = a.left - f.left;
      else if (a.right > f.right) sobra = a.right - f.right;
      if (sobra !== 0) faixa.scrollBy?.({ left: sobra });
    };
    mostrar();
    if (typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(mostrar);
    for (const alvo of [faixa, ...faixa.children]) observador.observe(alvo);
    return () => observador.disconnect();
  }, [item, chave]);
}
