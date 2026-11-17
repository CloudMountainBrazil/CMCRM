import {
  DETALHES_DO_EVENTO,
  type DetailsDoEvento,
  type NomeDeEvento,
  type RegraDeChave,
  type ValorDeDetail,
} from "../../src/modules/presales-inbound/inbound-contract.js";

/** Um valor que a regra aceita (o de menor risco: o piso da faixa, o 1º do enum). */
function valorValido(regra: RegraDeChave): ValorDeDetail {
  switch (regra.tipo) {
    case "int":
      return regra.min;
    case "pct":
      return 55.5;
    case "bool":
      return true;
    case "date":
      return "2026-11-16";
    case "ref":
      return "ref_1";
    case "slug":
      return "um_slug";
    case "enum":
      return regra.valores[0]!;
  }
}

/** `details` mínimo válido de um evento: só as chaves obrigatórias, cada uma com um valor conforme a regra. */
export function detailsMinimo(evento: NomeDeEvento): DetailsDoEvento {
  const saida: DetailsDoEvento = {};
  for (const [chave, regra] of Object.entries(DETALHES_DO_EVENTO[evento])) {
    if (regra.obrigatoria) saida[chave] = valorValido(regra);
  }
  return saida;
}
