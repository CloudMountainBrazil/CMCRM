import { useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import { confirmClientResponse, type TaskDto } from "../../api/tasks.js";
import { InlineError } from "../../shared/InlineError.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { Button } from "./ui.js";

/** `AAAA-MM-DDTHH:mm` na hora do aparelho, como o campo `datetime-local` espera. */
const agoraNoCampo = () => new Date().toLocaleString("sv-SE").slice(0, 16).replace(" ", "T");

/** R4-3-004: a resposta ao cliente só conta quando o BDM a confirma. */
export function RespostaAoClienteDialog({
  tarefa,
  desabilitado,
  dica,
  onSalva,
}: {
  tarefa: TaskDto;
  desabilitado?: boolean;
  dica?: string;
  onSalva: (tarefa: TaskDto) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [quando, setQuando] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const emCurso = useRef(false);

  function aoMudarAbertura(proximo: boolean) {
    setAberto(proximo);
    if (proximo) {
      setQuando(agoraNoCampo());
      setErro(null);
    }
  }

  async function confirmar() {
    if (emCurso.current) return;
    emCurso.current = true;
    setEnviando(true);
    setErro(null);
    try {
      const salva = await confirmClientResponse(
        tarefa.id,
        quando ? new Date(quando).toISOString() : undefined,
      );
      setAberto(false);
      onSalva(salva);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível registrar a resposta.");
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  }

  const temCliente = tarefa.companyId || tarefa.opportunityId || tarefa.personId;
  const cabe = !tarefa.archivedAt && tarefa.status !== "cancelada" && !!tarefa.assigneeUserId;
  if (!temCliente || !cabe || tarefa.firstResponseAt) return null;

  return (
    <FormDialog
      trigger={
        <Button
          variant="ghost"
          className="px-2.5 py-1 type-button-sm"
          disabled={desabilitado}
          title={dica}
        >
          Respondi ao cliente
        </Button>
      }
      title="Confirmar resposta ao cliente"
      description="Registre quando o cliente recebeu a primeira resposta. Nada interno conta, e a primeira confirmação fica."
      tamanho="curto"
      open={aberto}
      onOpenChange={aoMudarAbertura}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void confirmar();
        }}
      >
        <Grade>
          <Campo label="Respondido em" htmlFor={`resposta-em-${tarefa.id}`} largura="inteiro">
            <Input
              id={`resposta-em-${tarefa.id}`}
              type="datetime-local"
              value={quando}
              onChange={(e) => setQuando(e.target.value)}
            />
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Confirmar resposta" rotuloEnviando="Registrando…" enviando={enviando} />
      </form>
    </FormDialog>
  );
}
