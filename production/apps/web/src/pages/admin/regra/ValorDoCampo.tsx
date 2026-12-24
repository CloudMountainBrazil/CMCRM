import { pedeDias, type CampoDeCondicao } from "../../../shared/condicaoCampos.js";
import { formatarDinheiro, lerDinheiro, lerPercentual } from "../../../shared/regra.js";
import { Input, Select } from "../ui.js";

/** O controle do valor conforme o tipo do campo: escolhe-se o que dá para escolher. */
export function ValorDoCampo({
  id,
  rotulo,
  campo,
  valor,
  operador = "",
  onChange,
}: {
  id: string;
  rotulo: string;
  campo: CampoDeCondicao;
  valor: string;
  operador?: string;
  onChange: (valor: string) => void;
}) {
  if (campo.tipo === "lista" || campo.tipo === "logico") {
    const itens = campo.opcoes ?? [];
    // valor gravado que saiu da lista (pessoa inativa, etapa desativada) continua selecionado
    const comAtual =
      valor && !itens.some((o) => o.value === valor)
        ? [...itens, { value: valor, label: "Valor atual (fora da lista)" }]
        : itens;
    return (
      <Select
        id={id}
        aria-label={rotulo}
        value={valor}
        onValueChange={onChange}
        options={comAtual}
      />
    );
  }
  const comum = { id, "aria-label": rotulo, className: "w-full" };
  if (pedeDias(operador)) {
    return (
      <span className="flex items-center gap-1.5">
        <Input
          {...comum}
          inputMode="numeric"
          value={valor}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        />
        <span aria-hidden="true" className="type-aux text-text-muted">
          {valor === "1" ? "dia" : "dias"}
        </span>
      </span>
    );
  }
  if (campo.tipo === "data") {
    return (
      <Input {...comum} type="date" value={valor} onChange={(e) => onChange(e.target.value)} />
    );
  }
  if (campo.tipo === "dinheiro") {
    return (
      <Input
        {...comum}
        inputMode="numeric"
        placeholder="R$ 0,00"
        value={formatarDinheiro(valor)}
        onChange={(e) => onChange(lerDinheiro(e.target.value))}
      />
    );
  }
  if (campo.tipo === "percentual") {
    return (
      <span className="flex items-center gap-1">
        <Input
          {...comum}
          inputMode="numeric"
          value={valor}
          onChange={(e) => onChange(lerPercentual(e.target.value))}
        />
        <span aria-hidden="true" className="type-aux text-text-muted">
          %
        </span>
      </span>
    );
  }
  return (
    <Input
      {...comum}
      inputMode={campo.tipo === "numero" ? "decimal" : undefined}
      value={valor}
      onChange={(e) =>
        onChange(campo.tipo === "numero" ? e.target.value.replace(/[^\d.,-]/g, "") : e.target.value)
      }
    />
  );
}
