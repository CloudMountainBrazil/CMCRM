import { type ReactNode, useEffect, useState } from "react";
import { ApiError } from "../api/client.js";
import { assignUnassignedOpportunity, type OpportunityListItemDto } from "../api/opportunities.js";
import { listUsers, type UserDto } from "../api/users-teams.js";
import { Acoes, Campo, FormDialog, Grade } from "./Formulario.js";
import { InlineError } from "./InlineError.js";
import { OwnerSelect } from "./OwnerSelect.js";

/**
 * Trocar o responsável de um ou vários negócios (dono, 24/12/2026). Usa a mesma rota da fila
 * "Sem responsável" (`PATCH /opportunities/sem-dono/:id/dono`): o servidor decide quem pode,
 * confere o destino, grava a trilha e avisa no sino o responsável novo e o anterior.
 */
export function TrocarResponsavelDialog({
  negocios,
  trigger,
  onTrocado,
}: {
  negocios: ReadonlyArray<Pick<OpportunityListItemDto, "id" | "name" | "ownerUserId">>;
  trigger: ReactNode;
  /** Recebe os negócios que de fato mudaram. */
  onTrocado: (atualizados: OpportunityListItemDto[]) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [novo, setNovo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const um = negocios.length === 1 ? negocios[0] : undefined;

  useEffect(() => {
    if (!aberto) return;
    let cancelado = false;
    listUsers({ eligibleOwner: true })
      .then((lista) => {
        if (!cancelado) setUsuarios(lista);
      })
      .catch(() => {
        if (!cancelado) setErro("Não foi possível carregar as pessoas.");
      });
    return () => {
      cancelado = true;
    };
  }, [aberto]);

  function aoMudarAbertura(proximo: boolean) {
    setAberto(proximo);
    setNovo(null);
    setErro(null);
  }

  async function trocar() {
    if (!novo) {
      setErro("Escolha o novo responsável.");
      return;
    }
    setEnviando(true);
    setErro(null);
    const alvos = negocios.filter((n) => n.ownerUserId !== novo);
    const resultados = await Promise.allSettled(
      alvos.map((n) => assignUnassignedOpportunity(n.id, novo)),
    );
    setEnviando(false);
    const feitos = resultados.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const falhas = resultados.flatMap((r, i) =>
      r.status === "rejected"
        ? [
            `${alvos[i]?.name}: ${r.reason instanceof ApiError ? r.reason.message : "não foi possível trocar"}`,
          ]
        : [],
    );
    if (feitos.length > 0) onTrocado(feitos);
    if (falhas.length > 0) setErro(falhas.join(" · "));
    else aoMudarAbertura(false);
  }

  return (
    <FormDialog
      trigger={trigger}
      title={um ? "Trocar responsável" : `Trocar responsável de ${negocios.length} negócios`}
      description="Quem passa a cuidar e quem deixa de cuidar recebem um aviso no sino."
      tamanho="curto"
      open={aberto}
      onOpenChange={aoMudarAbertura}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void trocar();
        }}
      >
        <Grade>
          <Campo label="Novo responsável" htmlFor="novo-responsavel" largura="inteiro">
            <OwnerSelect
              id="novo-responsavel"
              value={novo}
              onChange={setNovo}
              users={usuarios.filter((u) => u.id !== um?.ownerUserId)}
              className="w-full"
            />
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Trocar" rotuloEnviando="Trocando…" enviando={enviando} />
      </form>
    </FormDialog>
  );
}
