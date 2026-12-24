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
          <div key={i} className="flex flex-wrap items-center gap-2 type-aux text-text">
            <span>De</span>
            <InputNumero
              aria-label={`Faixa ${i + 1}: de (%)`}
              className="w-16"
              value={linha.minPercent}
              onChange={(e) => mudar(i, { minPercent: e.target.value })}
            />
            <span>até</span>
            <InputNumero
              aria-label={`Faixa ${i + 1}: até (%)`}
              className="w-16"
              value={linha.maxPercent}
              onChange={(e) => mudar(i, { maxPercent: e.target.value })}
            />
            <span>%</span>
            <label className="flex items-center gap-1.5">
              <Checkbox
                id={`alcada-auto-${i}`}
                checked={linha.autoApprove}
                onChange={(e) => mudar(i, { autoApprove: e.target.checked })}
              />
              automática
            </label>
            {linha.autoApprove ? null : (
              <>
                <Select
                  aria-label={`Faixa ${i + 1}: capacidade exigida`}
                  className="w-44"
                  value={linha.requiredCapability}
                  onValueChange={(v) => mudar(i, { requiredCapability: v })}
                  options={CAPACIDADES}
                />
                <InputNumero
                  inteiro
                  aria-label={`Faixa ${i + 1}: prazo em horas`}
                  className="w-20"
                  placeholder="prazo (h)"
                  value={linha.deadlineHours}
                  onChange={(e) => mudar(i, { deadlineHours: e.target.value })}
                />
              </>
            )}
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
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
