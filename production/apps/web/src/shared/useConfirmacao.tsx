import { useState } from "react";
import { ConfirmarDialog } from "./ConfirmarDialog.js";

export interface PedidoDeConfirmacao {
  titulo: string;
  /** O que muda, o que volta e o que não volta. */
  texto: string;
  rotulo: string;
  perigo?: boolean;
  acao: () => Promise<unknown> | unknown;
}

/** Ação que muda ou apaga dado nunca vai no primeiro toque (dono, 25/12). */
export function useConfirmacao() {
  const [pedido, setPedido] = useState<PedidoDeConfirmacao | null>(null);
  const dialogo = pedido ? (
    <ConfirmarDialog
      titulo={pedido.titulo}
      texto={pedido.texto}
      rotulo={pedido.rotulo}
      perigo={pedido.perigo}
      onConfirmar={async () => pedido.acao()}
      onFechar={() => setPedido(null)}
    />
  ) : null;
  return { pedir: setPedido, dialogo };
}
