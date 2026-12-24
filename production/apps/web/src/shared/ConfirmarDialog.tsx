import { useState } from "react";
import { ApiError } from "../api/client.js";
import { Acoes, FormDialog } from "./Formulario.js";
import { InlineError } from "./InlineError.js";

/** Confirmação de ação sem volta. A recusa do servidor aparece dentro do próprio popup. */
export function ConfirmarDialog({
  titulo,
  texto,
  rotulo,
  onConfirmar,
  onFechar,
}: {
  titulo: string;
  texto: string;
  rotulo: string;
  onConfirmar: () => Promise<unknown>;
  onFechar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [executando, setExecutando] = useState(false);

  async function confirmar() {
    setExecutando(true);
    setErro(null);
    try {
      await onConfirmar();
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir.");
      setExecutando(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onFechar()}
      title={titulo}
      description={texto}
      tamanho="confirmacao"
    >
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo={rotulo}
        desabilitado={executando}
        onConfirmar={() => void confirmar()}
        onCancelar={onFechar}
      />
    </FormDialog>
  );
}
