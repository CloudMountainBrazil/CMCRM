import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { correctSaleDate, type OpportunityListItemDto } from "../../api/opportunities.js";
import { Acoes, Campo, FormDialog, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import {
  formatCurrencyBRL,
  opportunityValueNumber,
  pedeJustificativa,
  todayDateInputValue,
} from "./format.js";

/** Dia em que a venda conta, para ler na tela. */
export function formatDiaDaVenda(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString("pt-BR") : "sem data";
}

/** Só aparece quando a data é de um mês anterior. */
export function CampoJustificativa({
  id,
  data,
  value,
  mostrarErro,
  onChange,
}: {
  id: string;
  data: string;
  value: string;
  mostrarErro: boolean;
  onChange: (value: string) => void;
}) {
  if (!pedeJustificativa(data)) return null;
  const erro = mostrarErro && value.trim().length < 5;
  return (
    <Campo
      label="Justificativa"
      htmlFor={id}
      error={erro}
      help={
        erro
          ? "Escreva por que a data é de um mês anterior."
          : "A data é de um mês anterior. O gestor será avisado."
      }
    >
      <Input id={id} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />
    </Campo>
  );
}

function CorrigirDataDaVenda({
  opportunity,
  onCorrigida,
  onFechar,
}: {
  opportunity: OpportunityListItemDto;
  onCorrigida: (atualizada: OpportunityListItemDto) => void;
  onFechar: () => void;
}) {
  const [data, setData] = useState("");
  const [justificativa, setJustificativa] = useState("");
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // A data antiga de mês anterior também muda um período já fechado.
  const atualAntiga = pedeJustificativa(
    opportunity.saleClosedAt ? new Date(opportunity.saleClosedAt).toLocaleDateString("sv-SE") : "",
  );
  const exigeTexto = pedeJustificativa(data) || atualAntiga;

  async function salvar() {
    setTentou(true);
    if (data === "" || data > todayDateInputValue()) return;
    if (exigeTexto && justificativa.trim().length < 5) return;
    setEnviando(true);
    setErro(null);
    try {
      onCorrigida(
        await correctSaleDate(opportunity.id, {
          effectiveCloseDate: data,
          justification: justificativa.trim() || undefined,
        }),
      );
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível corrigir a data.");
      setEnviando(false);
    }
  }

  const futura = data > todayDateInputValue();
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onFechar();
      }}
      title="Corrigir data da venda"
      description={`Hoje a venda conta em ${formatDiaDaVenda(opportunity.saleClosedAt)}. Metas e relatórios são recalculados.`}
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
        <Campo
          label="Data em que a venda foi fechada"
          htmlFor="venda-data"
          error={futura || (tentou && data === "")}
          help={
            futura
              ? "A data não pode ser no futuro."
              : tentou && data === ""
                ? "Informe a data."
                : undefined
          }
        >
          <Input
            id="venda-data"
            type="date"
            max={todayDateInputValue()}
            value={data}
            onChange={(e) => setData(e.target.value)}
          />
        </Campo>
        {exigeTexto ? (
          <Campo
            label="Justificativa"
            htmlFor="venda-justificativa"
            error={tentou && justificativa.trim().length < 5}
            help="A mudança atinge um mês anterior. O gestor será avisado."
          >
            <Input
              id="venda-justificativa"
              value={justificativa}
              maxLength={500}
              onChange={(e) => setJustificativa(e.target.value)}
            />
          </Campo>
        ) : null}
        <Acoes rotulo="Salvar data" enviando={enviando} onCancelar={onFechar} />
      </form>
    </FormDialog>
  );
}

/** Faixa do negócio fechado; na venda ganha mostra a data em que conta e deixa corrigir. */
export function ClosedBanner({
  rotulo,
  opportunity,
  podeCorrigir,
  onCorrigida,
}: {
  /** Ausente = negócio aberto: não há faixa. */
  rotulo?: string;
  opportunity: OpportunityListItemDto;
  podeCorrigir: boolean;
  onCorrigida: (atualizada: OpportunityListItemDto) => void;
}) {
  const [corrigindo, setCorrigindo] = useState(false);
  const ganha = opportunity.status === "ganha";
  if (!rotulo) return null;
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 font-sans type-aux ${ganha ? "border-success bg-success-bg text-success" : "border-danger bg-danger-bg text-danger"}`}
    >
      <span>
        Oportunidade fechada como {rotulo} —{" "}
        {opportunity.outcomeReason ??
          formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency)}
        .{ganha ? ` Venda em ${formatDiaDaVenda(opportunity.saleClosedAt)}.` : ""}
      </span>
      {ganha && podeCorrigir ? (
        <button
          type="button"
          onClick={() => setCorrigindo(true)}
          className="min-h-9 rounded border border-border-strong bg-surface px-3 text-text outline-none hover:bg-mist focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent"
        >
          Corrigir data
        </button>
      ) : null}
      {corrigindo ? (
        <CorrigirDataDaVenda
          opportunity={opportunity}
          onCorrigida={onCorrigida}
          onFechar={() => setCorrigindo(false)}
        />
      ) : null}
    </div>
  );
}
