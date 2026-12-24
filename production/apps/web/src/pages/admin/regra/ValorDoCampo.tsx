import type { ChangeEvent } from "react";
import { pedeDias, type CampoDeCondicao } from "../../../shared/condicaoCampos.js";
import { InputDeReais, InputNumero } from "../../../shared/Formulario.js";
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
  const digitado = {
    ...comum,
    value: valor,
    onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
  };
  if (pedeDias(operador)) {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <InputNumero {...digitado} inteiro />
        <span aria-hidden="true" className="type-aux text-text-muted">
          {valor === "1" ? "dia" : "dias"}
        </span>
      </span>
    );
  }
  if (campo.tipo === "data") {
    return <Input {...digitado} type="date" />;
  }
  if (campo.tipo === "dinheiro") {
    return <InputDeReais {...digitado} placeholder="R$ 0,00" />;
  }
  if (campo.tipo === "percentual") {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <InputNumero {...digitado} />
        <span aria-hidden="true" className="type-aux text-text-muted">
          %
        </span>
      </span>
    );
  }
  if (campo.tipo === "numero") return <InputNumero {...digitado} />;
  return <Input {...digitado} />;
}
