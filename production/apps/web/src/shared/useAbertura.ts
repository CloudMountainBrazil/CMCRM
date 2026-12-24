import { useState } from "react";

export interface AberturaControlada {
  /** Informado, quem abre e fecha é o chamador, e o diálogo não desenha gatilho próprio. */
  aberto?: boolean;
  aoMudarAbertura?: (aberto: boolean) => void;
}

/** Estado de abertura de um diálogo que serve com gatilho próprio ou aberto de fora (menu "Criar"). */
export function useAbertura({ aberto, aoMudarAbertura }: AberturaControlada) {
  const [interno, setInterno] = useState(false);
  return {
    controlado: aberto !== undefined,
    open: aberto ?? interno,
    setOpen(proximo: boolean) {
      setInterno(proximo);
      aoMudarAbertura?.(proximo);
    },
  };
}
