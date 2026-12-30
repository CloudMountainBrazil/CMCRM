import type { Aviso } from "./fonte.js";

/**
 * Duas publicações do PNCP que o banco pôs em dúvida (mesmo órgão e mesmo processo ou número):
 * só a PROVA de que são compras diferentes libera o par. Na incerteza continua retido, porque
 * liberar errado cria dois leads para a mesma licitação.
 */

/** Código que o próprio sistema de compras gera, um por compra (SIMPAS e dispensas da Bahia). */
const CODIGO = /^(?:[A-Z]{2,3}\d{11,}|\d{5}[A-Z]{2}\d{7,})$/;

const VAZIAS = new Set(
  (
    "a o as os de da do das dos e em para por com no na ao aos que um uma objeto presente " +
    "aquisicao contratacao empresa especializada especializado registro precos preco eventual " +
    "futura futuras futuro fornecimento servico servicos material materiais compra compras " +
    "publicas portal pessoa juridica conforme termo referencia anexo edital aviso"
  ).split(" "),
);

const palavras = (s: string) =>
  new Set(
    (
      s
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .match(/[a-z0-9]{2,}/g) ?? []
    ).filter((p) => !VAZIAS.has(p)),
  );

/** Menos da metade das palavras do menor objeto aparece no outro. */
function objetosDistintos(a: string, b: string) {
  const x = palavras(a);
  const y = palavras(b);
  if (!x.size || !y.size) return false;
  let comuns = 0;
  for (const p of x) if (y.has(p)) comuns++;
  return comuns / Math.min(x.size, y.size) < 0.5;
}

const soDigitos = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");

export function certamesDiferentes(a: Aviso, b: Aviso): boolean {
  // Outro sistema republica a mesma compra com outro número e outro texto: nunca prova nada.
  if (!a.sistema || a.sistema !== b.sistema) return false;
  const va = a.orcamento.valor;
  const vb = b.orcamento.valor;
  if (va && va === vb) return false;
  const [na, nb] = [a.numero ?? "", b.numero ?? ""];
  if (CODIGO.test(na) && CODIGO.test(nb) && na !== nb && a.cnpj === b.cnpj && va && vb) return true;
  const da = soDigitos(na.replace(new RegExp(`/\\s*${a.ano}`), ""));
  const db = soDigitos(nb.replace(new RegExp(`/\\s*${b.ano}`), ""));
  if (!da || !db || !objetosDistintos(a.objeto, b.objeto)) return false;
  if (da !== db) return true;
  // Mesmo número: só com processos sem relação e outra unidade ou modalidade.
  const pa = soDigitos(a.processo ?? "");
  const pb = soDigitos(b.processo ?? "");
  return (
    !!pa &&
    !!pb &&
    !pa.includes(pb) &&
    !pb.includes(pa) &&
    (a.unidade !== b.unidade || a.modalidade !== b.modalidade)
  );
}
