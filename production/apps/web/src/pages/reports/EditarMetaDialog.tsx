import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { updateSalesTarget } from "../../api/sales-targets.js";
import { Acoes, Campo, FormDialog, Grade, Input, InputNumero } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { escreverNumero, lerNumero } from "../../shared/numero.js";

export function EditarMetaDialog({
  meta,
  onFechar,
  onSalvo,
}: {
  meta: { id: string; targetValue: number; label: string };
  onFechar: () => void;
  onSalvo: () => void;
}) {
  const [valor, setValor] = useState(() => escreverNumero(Number(meta.targetValue)));
  const [rotulo, setRotulo] = useState(meta.label);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const numero = lerNumero(valor);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await updateSalesTarget(meta.id, { targetValue: numero, label: rotulo.trim() });
      onSalvo();
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar a meta.");
      setSalvando(false);
    }
  }

  return (
    <FormDialog
      open
      tamanho="curto"
      onOpenChange={(open) => !open && onFechar()}
      title="Editar meta"
    >
      <Grade>
        <Campo label="Nome" htmlFor="meta-rotulo" largura="inteiro">
          <Input id="meta-rotulo" value={rotulo} onChange={(e) => setRotulo(e.target.value)} />
        </Campo>
        <Campo label="Valor da meta" htmlFor="meta-valor" largura="medio">
          <InputNumero id="meta-valor" value={valor} onChange={(e) => setValor(e.target.value)} />
        </Campo>
      </Grade>
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo="Salvar"
        desabilitado={!valor.trim() || !Number.isFinite(numero) || salvando}
        onConfirmar={() => void salvar()}
        onCancelar={onFechar}
      />
    </FormDialog>
  );
}
