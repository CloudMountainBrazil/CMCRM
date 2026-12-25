import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { replaceApprovalTiers, type ApprovalTierDto } from "../../api/organizations.js";
import { Acoes, InputNumero } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { avisoDoNumero, escreverNumero, lerNumero } from "../../shared/numero.js";
import { Button, Checkbox, Dialog, Select } from "./ui.js";

interface Faixa {
  minPercent: string;
  maxPercent: string;
  autoApprove: boolean;
  requiredCapability: string;
  deadlineHours: string;
}

const CAPACIDADES = [
  { value: "approvals.decide", label: "Decidir aprovações" },
  { value: "approvals.decide.exception", label: "Decidir exceções" },
];

const paraFaixa = (t: ApprovalTierDto): Faixa => ({
  minPercent: escreverNumero(Number(t.minPercent)),
  maxPercent: escreverNumero(Number(t.maxPercent)),
  autoApprove: t.autoApprove,
  requiredCapability: t.requiredCapability ?? "approvals.decide",
  deadlineHours: t.deadlineHours === null ? "" : String(t.deadlineHours),
});

/** A escada é salva inteira: o servidor recusa vão, sobreposição e faixa sem quem decida. */
export function EditarAlcadasDialog({
  faixas,
  onFechar,
  onSalvo,
}: {
  faixas: ApprovalTierDto[];
  onFechar: () => void;
  onSalvo: () => Promise<void>;
}) {
  const [linhas, setLinhas] = useState<Faixa[]>(() => faixas.map(paraFaixa));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const mudar = (indice: number, mudanca: Partial<Faixa>) =>
    setLinhas((atual) => atual.map((l, i) => (i === indice ? { ...l, ...mudanca } : l)));

  async function salvar() {
    const errada = linhas.some(
      (l) =>
        !l.minPercent.trim() ||
        !l.maxPercent.trim() ||
        avisoDoNumero(l.minPercent) ||
        avisoDoNumero(l.maxPercent) ||
        (!l.autoApprove && avisoDoNumero(l.deadlineHours, true)),
    );
    if (errada) {
      setErro("Preencha “de” e “até” de cada faixa com números; o prazo é em horas inteiras.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await replaceApprovalTiers(
        linhas.map((l) => ({
          minPercent: lerNumero(l.minPercent),
          maxPercent: lerNumero(l.maxPercent),
          autoApprove: l.autoApprove,
          requiredCapability: l.autoApprove ? null : l.requiredCapability,
          deadlineHours: l.autoApprove || !l.deadlineHours ? null : lerNumero(l.deadlineHours),
        })),
      );
      await onSalvo();
      onFechar();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar as alçadas.");
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open
      tamanho="longo"
      onOpenChange={(open) => !open && onFechar()}
      title="Editar alçadas"
      description="Cada faixa começa onde a anterior termina."
    >
      <div className="flex flex-col gap-2">
        {linhas.map((linha, i) => (
          <div
            key={i}
            className="grid grid-cols-2 items-end gap-2 rounded-lg border border-border p-2.5 type-aux text-text sm:grid-cols-[6rem_6rem_7rem_minmax(12rem,1fr)_8rem_auto]"
          >
            <label className="flex flex-col gap-1">
              De (%)
              <InputNumero
                aria-label={`Faixa ${i + 1}: de (%)`}
                value={linha.minPercent}
                onChange={(e) => mudar(i, { minPercent: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              Até (%)
              <InputNumero
                aria-label={`Faixa ${i + 1}: até (%)`}
                value={linha.maxPercent}
                onChange={(e) => mudar(i, { maxPercent: e.target.value })}
              />
            </label>
            <label className="flex items-center gap-1.5 pb-2">
              <Checkbox
                id={`alcada-auto-${i}`}
                checked={linha.autoApprove}
                onChange={(e) => mudar(i, { autoApprove: e.target.checked })}
              />
              automática
            </label>
            {linha.autoApprove ? (
              <span className="hidden sm:col-span-2 sm:block" />
            ) : (
              <>
                <div className="flex flex-col gap-1">
                  <span aria-hidden="true">Quem decide</span>
                  <Select
                    aria-label={`Faixa ${i + 1}: quem decide`}
                    value={linha.requiredCapability}
                    onValueChange={(v) => mudar(i, { requiredCapability: v })}
                    options={CAPACIDADES}
                  />
                </div>
                <label className="flex flex-col gap-1">
                  Prazo (horas)
                  <InputNumero
                    inteiro
                    aria-label={`Faixa ${i + 1}: prazo em horas`}
                    value={linha.deadlineHours}
                    onChange={(e) => mudar(i, { deadlineHours: e.target.value })}
                  />
                </label>
              </>
            )}
            <Button
              variant="ghost"
              className="justify-self-start px-2.5 py-1 type-button-sm"
              aria-label={`Remover a faixa ${i + 1}`}
              disabled={linhas.length === 1}
              onClick={() => setLinhas((atual) => atual.filter((_, j) => j !== i))}
            >
              Remover
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          className="self-start"
          onClick={() =>
            setLinhas((atual) => [
              ...atual,
              {
                minPercent: atual.at(-1)?.maxPercent ?? "0",
                maxPercent: "",
                autoApprove: false,
                requiredCapability: "approvals.decide",
                deadlineHours: "",
              },
            ])
          }
        >
          + Faixa
        </Button>
      </div>
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo="Salvar alçadas"
        desabilitado={salvando || linhas.some((l) => !l.minPercent || !l.maxPercent)}
        onConfirmar={() => void salvar()}
        onCancelar={onFechar}
      />
    </Dialog>
  );
}
