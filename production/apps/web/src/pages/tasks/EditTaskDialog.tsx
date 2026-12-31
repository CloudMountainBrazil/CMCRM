import { useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import { updateTask, type TaskDto } from "../../api/tasks.js";
import { InlineError } from "../../shared/InlineError.js";
import { Button } from "./ui.js";
import { dateOnlyToIsoBusinessNoon, isoToDateOnly } from "./format.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";

/**
 * CRM-L5 (item 2): editar o texto da tarefa (título, descrição e prazo) pela tela. O servidor já aceitava
 * (`PATCH /tasks/:id`, mesmo escopo e mesma permissão de concluir e arquivar); faltava a tela. A
 * auditoria é a do servidor, que grava toda alteração da linha.
 */
export function EditTaskDialog({
  tarefa,
  desabilitado,
  dica,
  onSalva,
  abrirAoMontar = false,
}: {
  tarefa: TaskDto;
  desabilitado?: boolean;
  dica?: string;
  onSalva: (tarefa: TaskDto) => void;
  /** A pessoa acabou de criar a tarefa em outra tela: ela abre sozinha. */
  abrirAoMontar?: boolean;
}) {
  const [aberto, setAberto] = useState(abrirAoMontar);
  const [titulo, setTitulo] = useState(tarefa.title);
  const [descricao, setDescricao] = useState(tarefa.description ?? "");
  const [prazo, setPrazo] = useState(isoToDateOnly(tarefa.dueAt));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const emCurso = useRef(false);

  function aoMudarAbertura(proximo: boolean) {
    setAberto(proximo);
    if (proximo) {
      setTitulo(tarefa.title);
      setDescricao(tarefa.description ?? "");
      setPrazo(isoToDateOnly(tarefa.dueAt));
      setErro(null);
    }
  }

  async function salvar() {
    if (emCurso.current) return;
    if (!titulo.trim()) {
      setErro("Informe o título.");
      return;
    }
    emCurso.current = true;
    setEnviando(true);
    setErro(null);
    try {
      const salva = await updateTask(tarefa.id, {
        title: titulo.trim(),
        description: descricao.trim(),
        // Só vai quando mudou: reenviar a mesma data trocaria a hora gravada.
        ...(prazo !== isoToDateOnly(tarefa.dueAt)
          ? { dueAt: dateOnlyToIsoBusinessNoon(prazo) ?? null }
          : {}),
      });
      setAberto(false);
      onSalva(salva);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar a tarefa.");
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <Button
          variant="ghost"
          className="px-2.5 py-1 type-button-sm"
          disabled={desabilitado}
          title={dica}
        >
          Editar
        </Button>
      }
      title="Editar tarefa"
      description="Muda o título, a descrição e o prazo. Responsável e prioridade seguem como estão."
      tamanho="curto"
      open={aberto}
      onOpenChange={aoMudarAbertura}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void salvar();
        }}
      >
        <Grade>
          <Campo label="Título" htmlFor={`editar-titulo-${tarefa.id}`} largura="inteiro">
            <Input
              id={`editar-titulo-${tarefa.id}`}
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
            />
          </Campo>
          <Campo
            label="Descrição (opcional)"
            htmlFor={`editar-descricao-${tarefa.id}`}
            largura="inteiro"
          >
            <Input
              id={`editar-descricao-${tarefa.id}`}
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
            />
          </Campo>
          <Campo label="Prazo (opcional)" htmlFor={`editar-prazo-${tarefa.id}`} largura="curto">
            <Input
              id={`editar-prazo-${tarefa.id}`}
              type="date"
              value={prazo}
              onChange={(e) => setPrazo(e.target.value)}
            />
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Salvar" rotuloEnviando="Salvando…" enviando={enviando} />
      </form>
    </FormDialog>
  );
}
