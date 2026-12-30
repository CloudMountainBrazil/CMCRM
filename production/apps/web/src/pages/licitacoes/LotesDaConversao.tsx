import type { LicitacaoDoLead } from "../../api/leads.js";
import { Campo, InputDeReais, Secao } from "../../shared/Formulario.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { lerNumero } from "../../shared/numero.js";

/** Só os lotes com valor; `null` quando algum texto não é número. */
export function lotesPreenchidos(
  valores: Record<number, string>,
): { item: number; value: number }[] | null {
  const lotes = Object.entries(valores)
    .filter(([, texto]) => texto.trim())
    .map(([item, texto]) => ({ item: Number(item), value: lerNumero(texto) ?? Number.NaN }));
  return lotes.every((l) => Number.isFinite(l.value)) ? lotes : null;
}

export function LotesDaConversao({
  itens,
  valores,
  aoMudar,
}: {
  itens: LicitacaoDoLead["itens"];
  valores: Record<number, string>;
  aoMudar: (v: Record<number, string>) => void;
}) {
  const soma = (lotesPreenchidos(valores) ?? []).reduce((total, l) => total + l.value, 0);
  return (
    <Secao titulo="Valor por lote">
      {itens.map((i) => (
        <Campo
          key={i.item}
          label={`Lote ${i.item}: ${i.descricao.slice(0, 80)}`}
          htmlFor={`lote-${i.item}`}
          largura="metade"
          help={
            i.valorEstimado === null
              ? undefined
              : `Estimado no edital: ${formatCurrencyExactBRL(i.valorEstimado)}`
          }
        >
          <InputDeReais
            id={`lote-${i.item}`}
            placeholder="Fica de fora"
            value={valores[i.item] ?? ""}
            onChange={(event) => aoMudar({ ...valores, [i.item]: event.target.value })}
          />
        </Campo>
      ))}
      <p className="col-span-full type-aux text-text" aria-live="polite">
        {soma > 0
          ? `A oportunidade vale a soma dos lotes: ${formatCurrencyExactBRL(soma)}.`
          : "Sem valor por lote, vale o campo Valor acima."}
      </p>
    </Secao>
  );
}
