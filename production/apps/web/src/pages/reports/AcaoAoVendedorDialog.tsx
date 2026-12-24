import { useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import type { PipelineRiskItemDto } from "../../api/analytics.js";
import { createTask } from "../../api/tasks.js";
import { InlineError } from "../../shared/InlineError.js";
import { dateOnlyToIsoBusinessNoon } from "../tasks/format.js";
import { Button } from "../tasks/ui.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";

function hojeEmFormatoDeData(): string {
  const agora = new Date();
  const mes = String(agora.getMonth() + 1).padStart(2, "0");
  const dia = String(agora.getDate()).padStart(2, "0");
  return `${agora.getFullYear()}-${mes}-${dia}`;
}

/**
 * CRM-L5 (item 1): "Criar ação ao vendedor" abre um diálogo — o que o vendedor vai receber e o
 * prazo — e só cria a tarefa quando a pessoa confirma. Antes o botão criava direto, sem
 * confirmação, e um segundo clique criava a segunda tarefa.
 *
 * Idempotência em duas camadas: o envio fica travado enquanto o pedido está em curso (ref, não
 * estado: dois cliques no mesmo tique não passam) e cada abertura do diálogo gera UMA
 * `clientRequestId` que a API usa para devolver a mesma tarefa em vez de criar outra.
 */
export function AcaoAoVendedorDialog({
  oportunidade,
  onCriada,
}: {
  oportunidade: PipelineRiskItemDto;
  onCriada: (oportunidadeId: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [titulo, setTitulo] = useState(`Tarefa — ${oportunidade.name}`);
  const [descricao, setDescricao] = useState("");
  const [prazo, setPrazo] = useState(hojeEmFormatoDeData());
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const emCurso = useRef(false);
  const chave = useRef<string>(crypto.randomUUID());

  function aoMudarAbertura(proximo: boolean) {
    setAberto(proximo);
    if (proximo) {
      chave.current = crypto.randomUUID();
      setTitulo(`Tarefa — ${oportunidade.name}`);
      setDescricao("");
      setPrazo(hojeEmFormatoDeData());
      setErro(null);
    }
  }

  async function confirmar() {
    if (emCurso.current) return;
    if (!titulo.trim()) {
      setErro("Informe o título da ação.");
      return;
    }
    emCurso.current = true;
    setEnviando(true);
    setErro(null);
    try {
      await createTask({
        title: titulo.trim(),
        description: descricao.trim() || undefined,
        assigneeUserId: oportunidade.ownerUserId ?? undefined,
        companyId: oportunidade.companyId,
        opportunityId: oportunidade.id,
        priority: "media",
        dueAt: dateOnlyToIsoBusinessNoon(prazo),
        origin: "manual",
        clientRequestId: chave.current,
      });
      setAberto(false);
      onCriada(oportunidade.id);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível criar a tarefa.");
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <Button variant="secondary" className="px-2.5 py-1 type-button-sm">
          Criar ação ao vendedor
        </Button>
      }
      title="Nova ação para o vendedor"
      description={
        oportunidade.ownerName
          ? `A tarefa vai para ${oportunidade.ownerName}, responsável por "${oportunidade.name}".`
          : `"${oportunidade.name}" não tem responsável: a tarefa fica sem responsável.`
      }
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
          <Campo label="Título" htmlFor="acao-titulo" largura="inteiro">
            <Input id="acao-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
          </Campo>
          <Campo label="O que o vendedor vai receber" htmlFor="acao-descricao" largura="inteiro">
            <Input
              id="acao-descricao"
              value={descricao}
              placeholder="Ex.: ligar hoje e confirmar o próximo passo"
              onChange={(e) => setDescricao(e.target.value)}
            />
          </Campo>
          <Campo label="Prazo" htmlFor="acao-prazo" largura="medio">
            <Input
              id="acao-prazo"
              type="date"
              value={prazo}
              onChange={(e) => setPrazo(e.target.value)}
            />
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Criar ação" rotuloEnviando="Criando…" enviando={enviando} />
      </form>
    </FormDialog>
  );
}
