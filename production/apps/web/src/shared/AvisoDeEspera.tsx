import { useEffect } from "react";

/**
 * O CMPCP fora do ar, dito do mesmo jeito para a demanda e para a mensagem. Passada a hora da
 * próxima tentativa, a tela se atualiza sozinha.
 */
export function AvisoDeEspera({
  em,
  onPassouAHora,
}: {
  em: string | null;
  onPassouAHora?: () => void;
}) {
  useEffect(() => {
    if (!em || !onPassouAHora) return;
    const espera = Math.max(new Date(em).getTime() - Date.now() + 3000, 10_000);
    const timer = setTimeout(onPassouAHora, espera);
    return () => clearTimeout(timer);
  }, [em, onPassouAHora]);
  const quando = em
    ? `, às ${new Date(em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
    : ", em instantes";
  return (
    <span role="status" className="block" data-testid="cmpcp-sem-resposta">
      O CMPCP não respondeu. A mensagem está guardada e o sistema tenta de novo sozinho{quando}.
    </span>
  );
}
