import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { updateOpportunity, type OpportunityListItemDto } from "../../api/opportunities.js";
import { ApiError } from "../../api/client.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";

/** "Definir ação" do Meu Dia (`?acao=1`): o formulário abre sozinho, UMA vez. */
export function ProximaAcaoPedida({
  opportunity,
  pode,
  onSalva,
}: {
  opportunity: OpportunityListItemDto | null;
  pode: boolean;
  onSalva: (atualizada: OpportunityListItemDto) => void;
}) {
  const pedida = useSearch({
    from: "/app/opportunities/$opportunityId",
    select: (search) => search.acao === true,
  });
  const [fechado, setFechado] = useState(false);
  if (!pedida || fechado || !opportunity || !pode) return null;
  return (
    <DefinirProximaAcaoDialog
      opportunity={opportunity}
      onFechar={() => setFechado(true)}
      onSalva={(atualizada) => {
        setFechado(true);
        onSalva(atualizada);
      }}
    />
  );
}

/** Grava só a próxima ação e o dia dela. */
function DefinirProximaAcaoDialog({
  opportunity,
  onSalva,
  onFechar,
}: {
  opportunity: OpportunityListItemDto;
  onSalva: (atualizada: OpportunityListItemDto) => void;
  onFechar: () => void;
}) {
  const [acao, setAcao] = useState(opportunity.nextAction ?? "");
  const [quando, setQuando] = useState((opportunity.nextActionDate ?? "").slice(0, 10));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    if (!acao.trim()) return;
    setEnviando(true);
    setErro(null);
    try {
      onSalva(
        await updateOpportunity(opportunity.id, {
          nextAction: acao.trim(),
          ...(quando ? { nextActionDate: quando } : {}),
        }),
      );
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar a próxima ação.");
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(aberto) => {
        if (!aberto) onFechar();
      }}
      title="Próxima ação"
      initialFocusId="proxima-acao-texto"
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void salvar();
        }}
      >
        {erro ? <InlineError message={erro} variant="banner" /> : null}
        <Grade>
          <Campo label="O que fazer" htmlFor="proxima-acao-texto" largura="metade">
            <Input
              id="proxima-acao-texto"
              value={acao}
              onChange={(evento) => setAcao(evento.target.value)}
              placeholder="Ex.: ligar para fechar o escopo"
            />
          </Campo>
          <Campo label="Quando" htmlFor="proxima-acao-data" largura="curto">
            <Input
              id="proxima-acao-data"
              type="date"
              value={quando}
              onChange={(evento) => setQuando(evento.target.value)}
            />
          </Campo>
        </Grade>
        <Acoes rotulo="Salvar" enviando={enviando} desabilitado={!acao.trim()} />
      </form>
    </FormDialog>
  );
}
