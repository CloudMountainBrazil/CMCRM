import { useEffect, useState } from "react";

/**
 * **Carrega o agregado da faixa de indicadores de uma tela** — doc 21 Fase 2.
 *
 * Empresas e Contatos fazem a mesma coisa: buscam o resumo do servidor, refazem a busca quando
 * uma ação do usuário muda os contadores (criar, importar, atribuir — daí `geracao`), e tratam
 * falha ESCONDENDO a faixa em vez de derrubar a tela. Esse último ponto é o motivo de o erro
 * virar `null` em silêncio aqui: a lista é o conteúdo principal, e uma faixa de contexto que
 * não respondeu não pode levar a tela junto — mesmo princípio de bloco que o Meu Dia adotou na
 * Fase 1 do doc 19.
 *
 * `carregar` entra nas dependências sem `useCallback` nas telas porque o que se passa é a
 * função importada do módulo de API, cuja identidade não muda entre renders. Passar um lambda
 * inline aqui refaria a busca a cada render — por isso o parâmetro é a função, não o corpo.
 */
export function useResumoDeFaixa<T>(carregar: () => Promise<T>, geracao: number): T | null {
  const [resumo, setResumo] = useState<T | null>(null);
  useEffect(() => {
    let cancelado = false;
    carregar().then(
      (dados) => {
        if (!cancelado) setResumo(dados);
      },
      () => {
        if (!cancelado) setResumo(null);
      },
    );
    return () => {
      cancelado = true;
    };
  }, [carregar, geracao]);
  return resumo;
}
