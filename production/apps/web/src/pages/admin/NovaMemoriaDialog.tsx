import { useState } from "react";
import { createMemoryEntry } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { Acoes, Grade } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { Dialog, Field, Input, Textarea } from "./ui.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/** Memória corporativa escrita pelo administrador: os agentes passam a conhecê-la. */
export function NovaMemoriaDialog({
  onFechar,
  onCriada,
}: {
  onFechar: () => void;
  onCriada: () => void;
}) {
  const criar = useChaveDeCriacao();
  const [content, setContent] = useState("");
  const [source, setSource] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await criar((chave) =>
        createMemoryEntry(
          {
            scopeType: "corporativa",
            content: content.trim(),
            source: source.trim(),
          },
          chave,
        ),
      );
      onCriada();
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar a memória.");
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open
      tamanho="curto"
      onOpenChange={(open) => !open && onFechar()}
      title="Nova memória"
      description="Vale para a organização inteira."
    >
      <Grade>
        <Field label="O que os agentes devem saber" htmlFor="memoria-conteudo" largura="inteiro">
          <Textarea
            id="memoria-conteudo"
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </Field>
        <Field label="De onde vem a informação" htmlFor="memoria-fonte" largura="inteiro">
          <Input
            id="memoria-fonte"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Ex.: política comercial de 2027"
          />
        </Field>
      </Grade>
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo="Salvar"
        desabilitado={!content.trim() || !source.trim() || salvando}
        onConfirmar={() => void salvar()}
        onCancelar={onFechar}
      />
    </Dialog>
  );
}
