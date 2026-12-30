import type { PipelineStageDto } from "../../api/pipelines.js";
import { Acoes, Campo, FormDialog, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { CampoMotivoDaPerda } from "./CampoMotivoDaPerda.js";
import { CampoJustificativa } from "./DataDaVenda.js";
import {
  avisoDeDataFutura,
  ehGanhoNovo,
  pedeData,
  rotuloDaData,
  todayDateInputValue,
} from "./format.js";

export interface DadosDaMudanca {
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
  justification?: string;
}

/** Dados que a etapa de destino exige, em janela sobre o quadro (o funil continua à vista). */
export function MudancaDeEtapaDialog({
  oportunidade,
  etapa,
  statusAtual,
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
  statusAtual?: string;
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
  const aviso = avisoDeDataFutura(etapa, dados.expectedCloseDate, statusAtual);
  const venda = ehGanhoNovo(etapa, statusAtual);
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
            label={rotuloDaData(etapa, statusAtual)}
            htmlFor="mudanca-data"
            error={falta(dados.expectedCloseDate)}
            help={falta(dados.expectedCloseDate) ? "Informe a data." : (aviso ?? undefined)}
          >
            <Input
              id="mudanca-data"
              type="date"
              max={venda ? todayDateInputValue() : undefined}
              value={dados.expectedCloseDate}
              onChange={(e) => onChange({ ...dados, expectedCloseDate: e.target.value })}
            />
          </Campo>
        ) : null}
        {venda ? (
          <CampoJustificativa
            id="mudanca-justificativa"
            data={dados.expectedCloseDate}
            value={dados.justification ?? ""}
            mostrarErro={tentou}
            onChange={(justification) => onChange({ ...dados, justification })}
          />
        ) : null}
        {etapa.type === "perdida" ? (
          <CampoMotivoDaPerda
            id="mudanca-motivo"
            value={dados.outcomeReason}
            mostrarErro={tentou}
            onChange={(outcomeReason) => onChange({ ...dados, outcomeReason })}
          />
        ) : null}
        <Acoes rotulo="Salvar e avançar" enviando={enviando} onCancelar={onCancelar} />
      </form>
    </FormDialog>
  );
}
