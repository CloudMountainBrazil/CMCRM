import { useEffect, useState } from "react";
import { getCustoDeIa, type AvisoDeCustoDto } from "../api/ai.js";

/**
 * R2-08 e R2-09 (dono, 30/12/2026): antes do clique a tela mostra o custo máximo real da ação;
 * não há segundo aceite. Sem teto informado pelo CMSaaS, a ação paga não é oferecida e a tela
 * diz por quê.
 */
export const SEM_CUSTO_MAXIMO =
  "Não foi possível saber o custo máximo agora, por isso a ação de IA não é oferecida. Recarregue a tela em instantes.";

export interface CustoDeIa {
  aviso: AvisoDeCustoDto | null;
  /** `true` quando a ação paga não deve ser oferecida. */
  bloqueado: boolean;
}

export function useCustoDeIa(acao: string | null): CustoDeIa {
  // A resposta guarda de que ação é: trocar de ação não mostra o custo da anterior.
  const [resposta, setResposta] = useState<{ acao: string; aviso: AvisoDeCustoDto } | null>(null);
  useEffect(() => {
    let vivo = true;
    if (!acao) return;
    Promise.resolve(getCustoDeIa(acao))
      .then((aviso) => {
        if (vivo && aviso?.mensagem) setResposta({ acao, aviso });
      })
      .catch(() => {
        if (vivo)
          setResposta({
            acao,
            aviso: {
              disponivel: false,
              mensagem: SEM_CUSTO_MAXIMO,
              maximoUsd: null,
              maximoBrl: null,
            },
          });
      });
    return () => {
      vivo = false;
    };
  }, [acao]);
  const aviso = resposta?.acao === acao ? resposta.aviso : null;
  return { aviso, bloqueado: aviso?.disponivel === false };
}

export function AvisoDeCustoDeIa({ custo, children }: { custo: CustoDeIa; children?: string }) {
  const mensagem = custo.aviso?.mensagem ?? "Calculando o custo máximo desta ação de IA…";
  return (
    <p className="font-sans type-aux text-text-muted" data-testid="aviso-de-custo-de-ia">
      {children ? `${children} ${mensagem}` : mensagem}
    </p>
  );
}
