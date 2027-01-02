import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { useEffect, useState } from "react";
import {
  createLossReason,
  deleteLossReason,
  listAllLossReasons,
  updateLossReason,
  type LossReasonTermDto,
} from "../../api/loss-reasons.js";
import { ApiError } from "../../api/client.js";
import { Acoes } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { Badge, Button, Dialog, Field, Input, SectionCard } from "./ui.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/** Cadastro dos motivos de perda, na tela dos funis. A API é só do Administrador da Organização. */
export function MotivosDePerdaCard() {
  const criar = useChaveDeCriacao();
  const { pedir, dialogo } = useConfirmacao();
  const [motivos, setMotivos] = useState<LossReasonTermDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  /** `id: null` = novo. */
  const [editando, setEditando] = useState<{ id: string | null; label: string } | null>(null);
  const [excluindo, setExcluindo] = useState<LossReasonTermDto | null>(null);

  function recarregar() {
    return listAllLossReasons()
      .then((lista) => setMotivos(lista))
      .catch((err) => setErro(mensagemDeCarregamento(err, "os motivos de perda")));
  }

  useEffect(() => {
    void recarregar();
  }, []);

  async function executar(acao: () => Promise<unknown>): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      await recarregar();
      return true;
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function salvar() {
    if (!editando) return;
    const { id, label } = editando;
    const ok = await executar(() =>
      id ? updateLossReason(id, { label }) : criar((chave) => createLossReason(label, chave)),
    );
    if (ok) setEditando(null);
  }

  async function excluir() {
    if (!excluindo) return;
    if (await executar(() => deleteLossReason(excluindo.id))) setExcluindo(null);
  }

  return (
    <SectionCard title="Motivos de perda" bodyClassName="flex flex-col gap-2">
      <p className="font-sans type-aux text-text-muted">
        Quem marca um negócio como perdido escolhe um destes. Sem nenhum motivo ativo, escreve à
        mão. Cadastre um motivo chamado "Outro" para aceitar uma explicação escrita.
      </p>
      {erro && !editando && !excluindo ? <InlineError message={erro} /> : null}
      {(motivos ?? []).map((motivo) => (
        <div
          key={motivo.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 break-words font-sans text-xs font-medium text-text">
              {motivo.label}
            </span>
            {!motivo.isActive ? <Badge variant="inactive">Desativado</Badge> : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              aria-label={`Renomear ${motivo.label}`}
              disabled={ocupado}
              onClick={() => {
                setErro(null);
                setEditando({ id: motivo.id, label: motivo.label });
              }}
            >
              Renomear
            </Button>
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              aria-label={`${motivo.isActive ? "Desativar" : "Ativar"} ${motivo.label}`}
              disabled={ocupado}
              onClick={() =>
                pedir({
                  titulo: `${motivo.isActive ? "Desativar" : "Ativar"} "${motivo.label}"`,
                  texto: motivo.isActive
                    ? "O motivo deixa de ser oferecido em novas perdas. As antigas não mudam."
                    : "O motivo volta a ser oferecido.",
                  rotulo: motivo.isActive ? "Desativar" : "Ativar",
                  acao: () =>
                    executar(() => updateLossReason(motivo.id, { active: !motivo.isActive })),
                })
              }
            >
              {motivo.isActive ? "Desativar" : "Ativar"}
            </Button>
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              aria-label={`Excluir ${motivo.label}`}
              disabled={ocupado}
              onClick={() => {
                setErro(null);
                setExcluindo(motivo);
              }}
            >
              Excluir
            </Button>
          </div>
        </div>
      ))}
      <div className="flex justify-end pt-1">
        <Button
          variant="secondary"
          disabled={ocupado}
          onClick={() => {
            setErro(null);
            setEditando({ id: null, label: "" });
          }}
        >
          + Motivo
        </Button>
      </div>

      <Dialog
        open={editando !== null}
        onOpenChange={(open) => !open && setEditando(null)}
        title={editando?.id ? "Renomear motivo" : "Novo motivo de perda"}
        description={
          editando?.id ? "Negócios já perdidos continuam com o nome anterior." : undefined
        }
      >
        {erro ? <InlineError message={erro} variant="banner" /> : null}
        <Field label="Nome" htmlFor="motivo-nome">
          <Input
            id="motivo-nome"
            maxLength={80}
            value={editando?.label ?? ""}
            onChange={(event) =>
              setEditando((atual) => atual && { ...atual, label: event.target.value })
            }
            placeholder="Ex.: Preço acima do orçamento"
          />
        </Field>
        <Acoes
          rotulo="Salvar motivo"
          desabilitado={(editando?.label.trim().length ?? 0) < 2 || ocupado}
          onConfirmar={() => void salvar()}
          onCancelar={() => setEditando(null)}
        />
      </Dialog>

      <Dialog
        tamanho="confirmacao"
        open={excluindo !== null}
        onOpenChange={(open) => !open && setExcluindo(null)}
        title="Excluir motivo"
        description={`"${excluindo?.label ?? ""}" sai da lista. Negócios já perdidos continuam com ele.`}
      >
        {erro ? <InlineError message={erro} variant="banner" /> : null}
        <Acoes
          rotulo="Excluir motivo"
          perigo
          desabilitado={ocupado}
          onConfirmar={() => void excluir()}
          onCancelar={() => setExcluindo(null)}
        />
      </Dialog>
      {dialogo}
    </SectionCard>
  );
}
