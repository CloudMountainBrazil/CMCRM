import { useEffect, useState } from "react";
import type { EnvioParado } from "../api/presales.js";
import { ComEscrita } from "./ComEscrita.js";
import { formatEventTimestamp } from "./datetime.js";

const BOTAO =
  "min-h-9 shrink-0 rounded border border-border bg-surface px-3 font-sans text-xs text-text " +
  "hover:bg-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent " +
  "disabled:opacity-50";

/** Demanda e arquivo levam o que a pessoa preencheu: só voltam a sair depois de confirmar (R2-05). */
const PEDE_CONFIRMACAO = new Set(["demanda", "arquivo"]);

function quando(e: EnvioParado): string {
  if (e.proximaTentativa) return `Próxima tentativa: ${formatEventTimestamp(e.proximaTentativa)}.`;
  if (e.parado) return "Parado: só sai se alguém enviar de novo.";
  return "";
}

/**
 * LOTE18: os envios ao CMPCP que ainda não chegaram. A mesma lista na Administração (todos, com a
 * oportunidade) e no cartão da demanda (só os dela).
 */
export function ListaDeEnvios({
  envios,
  onReenviar,
  ocupado,
  somenteLeitura = false,
  mostrarOportunidade = false,
  semBotao,
}: {
  envios: EnvioParado[];
  onReenviar: (envio: EnvioParado) => void;
  ocupado: boolean;
  somenteLeitura?: boolean;
  mostrarOportunidade?: boolean;
  /** Tipo cujo reenvio já tem botão próprio na tela. */
  semBotao?: string;
}) {
  const [confirmando, setConfirmando] = useState<string | null>(null);
  if (envios.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="Envios que não chegaram ao CMPCP">
      {envios.map((e) => (
        <li
          key={e.id}
          data-testid="presales-envio"
          className={`flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-start sm:justify-between ${
            e.parado ? "border-danger bg-danger-bg" : "border-border bg-surface"
          }`}
        >
          <div className="min-w-0 break-words font-sans type-aux text-text-soft">
            <p className="text-text">{e.oQue}</p>
            {mostrarOportunidade && e.opportunityId ? (
              <p>
                Oportunidade:{" "}
                <a href={`/app/opportunities/${e.opportunityId}`} className="underline">
                  {e.oportunidade ?? "abrir"}
                </a>
              </p>
            ) : null}
            <p>Esperando desde {formatEventTimestamp(e.desde)}.</p>
            <p className={e.parado ? "text-danger" : "text-warning"}>{e.motivo}</p>
            <p>{quando(e)}</p>
          </div>
          {e.podeEnviarDeNovo && e.tipo !== semBotao && !somenteLeitura ? (
            <ComEscrita>
              <button
                type="button"
                className={BOTAO}
                disabled={ocupado}
                onClick={() => {
                  if (PEDE_CONFIRMACAO.has(e.tipo) && confirmando !== e.id) {
                    setConfirmando(e.id);
                    return;
                  }
                  setConfirmando(null);
                  onReenviar(e);
                }}
              >
                {confirmando === e.id ? "Confirmar o envio" : "Enviar de novo"}
              </button>
            </ComEscrita>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Enquanto há envio esperando, a tela se atualiza sozinha: o que chega sai da lista. */
export function useAtualizarEnquantoEspera(esperando: boolean, atualizar: () => void): void {
  useEffect(() => {
    if (!esperando) return;
    const timer = setInterval(atualizar, 15_000);
    return () => clearInterval(timer);
  }, [esperando, atualizar]);
}
