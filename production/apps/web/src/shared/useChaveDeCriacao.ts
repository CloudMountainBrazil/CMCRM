import { useCallback, useEffect, useRef } from "react";
import { generateRequestId } from "../observability/trace-propagation.js";

/**
 * CMCRM-LOTE24: a chave de cada criação. O mesmo formulário repete a mesma chave (clique repetido,
 * nova tentativa depois de a resposta se perder) e o servidor grava uma vez só. A chave muda depois
 * de gravar e quando o formulário abre de novo (`aberto`), então dois registros iguais feitos de
 * propósito são gravados.
 *
 * Uso: `const criar = useChaveDeCriacao(open); await criar((chave) => createLead(dados, chave));`
 */
export function useChaveDeCriacao(aberto: unknown = true) {
  const chave = useRef("");
  useEffect(() => {
    if (aberto) chave.current = "";
  }, [aberto]);
  return useCallback(async <T>(gravar: (chave: string) => Promise<T>): Promise<T> => {
    chave.current ||= generateRequestId();
    const usada = chave.current;
    const resultado = await gravar(usada);
    if (chave.current === usada) chave.current = "";
    return resultado;
  }, []);
}
