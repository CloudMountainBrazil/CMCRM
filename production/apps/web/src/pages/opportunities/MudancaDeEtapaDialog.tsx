import type { PipelineStageDto } from "../../api/pipelines.js";
import { Acoes, Campo, FormDialog, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { avisoDeDataFutura, pedeData, rotuloDaData } from "./format.js";

export interface DadosDaMudanca {
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
}

/** Dados que a etapa de destino exige, em janela sobre o quadro (o funil continua à vista). */
export function MudancaDeEtapaDialog({
  oportunidade,
  etapa,
  dados,
  erro,
  enviando,
  tentou,
  onChange,
  onCancelar,
  onSalvar,
}: {
  oportunidade: string;
  etapa: PipelineStageDto;
  dados: DadosDaMudanca;
  erro: string | null;
  enviando: boolean;
  /** Já houve tentativa de salvar: só então o campo vazio vira erro. */
  tentou: boolean;
  onChange: (dados: DadosDaMudanca) => void;
  onCancelar: () => void;
  onSalvar: () => void;
}) {
  const falta = (valor: string) => tentou && valor.trim() === "";
  const aviso = avisoDeDataFutura(etapa, dados.expectedCloseDate);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancelar();
      }}
      title={`Mover para ${etapa.name}`}
      description={`"${oportunidade}": preencha os dados para continuar.`}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          onSalvar();
        }}
      >
        {erro ? <InlineError message={erro} variant="banner" /> : null}
        {etapa.requiresNextAction ? (
          <Campo
            label="Próxima ação"
            htmlFor="mudanca-proxima-acao"
            error={falta(dados.nextAction)}
            help={falta(dados.nextAction) ? "Informe a próxima ação." : undefined}
          >
            <Input
              id="mudanca-proxima-acao"
              value={dados.nextAction}
              onChange={(e) => onChange({ ...dados, nextAction: e.target.value })}
              placeholder="Descreva a próxima ação"
            />
          </Campo>
        ) : null}
        {pedeData(etapa) ? (
          <Campo
            label={rotuloDaData(etapa)}
            htmlFor="mudanca-data"
            error={falta(dados.expectedCloseDate)}
            help={falta(dados.expectedCloseDate) ? "Informe a data." : (aviso ?? undefined)}
          >
            <Input
              id="mudanca-data"
              type="date"
              value={dados.expectedCloseDate}
              onChange={(e) => onChange({ ...dados, expectedCloseDate: e.target.value })}
            />
          </Campo>
        ) : null}
        {etapa.type === "perdida" ? (
          <Campo
            label="Motivo da perda"
            htmlFor="mudanca-motivo"
            error={falta(dados.outcomeReason)}
            help={falta(dados.outcomeReason) ? "Informe o motivo." : undefined}
          >
            <Input
              id="mudanca-motivo"
              value={dados.outcomeReason}
              onChange={(e) => onChange({ ...dados, outcomeReason: e.target.value })}
              placeholder="Descreva o motivo"
            />
          </Campo>
        ) : null}
        <Acoes rotulo="Salvar e avançar" enviando={enviando} onCancelar={onCancelar} />
      </form>
    </FormDialog>
  );
}
