import { useEffect, useRef } from "react";

/**
 * O menu "Criar" da barra grava registro sem passar pela tela aberta. A tela que lista aquele
 * tipo escuta este aviso e relê, para não continuar mostrando a lista de antes.
 */
export type TipoCriado = "tarefa" | "atividade";

const EVENTO = "cmcrm:registro-criado";

export function avisarRegistroCriado(tipo: TipoCriado): void {
  window.dispatchEvent(new CustomEvent<TipoCriado>(EVENTO, { detail: tipo }));
}

export function useAoCriarRegistro(tipo: TipoCriado, reler: () => void): void {
  const ref = useRef(reler);
  useEffect(() => {
    ref.current = reler;
  });
  useEffect(() => {
    function aoCriar(evento: Event) {
      if ((evento as CustomEvent<TipoCriado>).detail === tipo) ref.current();
    }
    window.addEventListener(EVENTO, aoCriar);
    return () => window.removeEventListener(EVENTO, aoCriar);
  }, [tipo]);
}
