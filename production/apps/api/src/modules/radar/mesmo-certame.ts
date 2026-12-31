import { num } from "./chaves.js";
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

/** Palavras que todo órgão tem no nome: sozinhas não dizem que é o mesmo ente. */
const DE_ORGAO = new Set(
  (
    "estado estadual governo secretaria fundo departamento diretoria companhia fundacao " +
    "instituto agencia superintendencia publico publica gestao unidade central geral " +
    "bahia pernambuco paraiba sul rio grande janeiro espirito santo"
  ).split(" "),
);

/** Parte das palavras do menor conjunto que aparece no outro, e quantas são. */
function emComum(x: Set<string>, y: Set<string>) {
  let comuns = 0;
  for (const p of x) if (y.has(p)) comuns++;
  return { comuns, parte: comuns / Math.min(x.size, y.size) || 0 };
}

const diaDe = (s: string | null) => (s ? Date.parse(s.slice(0, 10)) / 86_400_000 : null);

/** Alguma data (proposta, abertura ou sessão) de um lado cai a até um dia de alguma do outro. */
function datasProximas(a: Aviso, b: Aviso) {
  const dias = (n: Aviso) =>
    [n.encerramento, n.abertura, n.sessao].map(diaDe).filter((d): d is number => d !== null);
  const dele = dias(b);
  return dias(a).some((x) => dele.some((y) => Math.abs(x - y) <= 1));
}

function mesmoOrgao(a: Aviso, b: Aviso) {
  if (a.cnpj && b.cnpj && a.cnpj.slice(0, 8) === b.cnpj.slice(0, 8)) return true;
  const nome = (n: Aviso) => new Set([...palavras(n.orgao)].filter((p) => !DE_ORGAO.has(p)));
  const r = emComum(nome(a), nome(b));
  return r.parte >= 0.6;
}

/** Cada objeto traz um número que o outro não tem (área, quantidade, lote). */
function medidasDiferentes(a: string, b: string) {
  const numeros = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)*/g) ?? []);
  const [x, y] = [numeros(a), numeros(b)];
  return [...x].some((n) => !y.has(n)) && [...y].some((n) => !x.has(n));
}

/** O processo de um lado é o começo do outro (pontuação e zeros à esquerda não contam). */
function processoContido(a: Aviso, b: Aviso) {
  const [x, y] = [soDigitos(a.processo ?? ""), soDigitos(b.processo ?? "")];
  return Math.min(x.length, y.length) >= 10 && (x.startsWith(y) || y.startsWith(x));
}

function mesmoNumero(a: Aviso, b: Aviso) {
  const n = num(a.numero, a.ano);
  return !!n && n === num(b.numero, b.ano) && a.ano === b.ano;
}

/** Mesma quantidade de itens e a maioria deles com a descrição correspondente. */
function mesmosItens(a: Aviso, b: Aviso) {
  if (!a.itens.length || a.itens.length !== b.itens.length) return false;
  const dele = b.itens.map((i) => palavras(i.descricao));
  const achados = a.itens.filter((i) => {
    const meu = palavras(i.descricao);
    return dele.some((d) => emComum(meu, d).parte >= 0.7);
  }).length;
  return achados / a.itens.length >= 0.7;
}

/**
 * A mesma compra publicada em DOIS sistemas com números de processo diferentes (L8F, P0F): o
 * banco não vê chave em comum. Semelhança de objeto, valor, itens, órgão e datas retém o segundo
 * lead como "pode ser repetida" para uma pessoa decidir. Nunca junta.
 */
export function pareceRepetida(a: Aviso, b: Aviso): boolean {
  // Lead digitado, arquivo e portal de fornecedores não dizem o estado: aí o órgão tem de bater.
  if (a.uf && b.uf && a.uf !== b.uf) return false;
  if ((!a.uf || !b.uf) && !mesmoOrgao(a, b)) return false;
  // Quem republica copia o valor; zero é "não informado".
  const [va, vb] = [a.orcamento.valor, b.orcamento.valor];
  const valorIgual = !!va && !!vb && Math.abs(va - vb) <= 1;
  const datas = datasProximas(a, b);
  // Anos diferentes sem data em comum é a recompra de todo ano.
  if (a.ano !== b.ano && !datas) return false;
  // Outro sistema corta ou emenda o processo e resume o objeto ("Aquisição de bens comuns").
  if (valorIgual && datas && (processoContido(a, b) || mesmoNumero(a, b))) return true;
  const objeto = emComum(palavras(a.objeto), palavras(b.objeto));
  if (objeto.comuns < 3 || objeto.parte < 0.6) return false;
  const itens = mesmosItens(a, b);
  const orgao = mesmoOrgao(a, b);
  if (valorIgual) return datas || orgao;
  if (itens) return datas || orgao;
  // Sem valor nem itens que confirmem: valores ou medidas diferentes são compras diferentes.
  if ((va && vb) || medidasDiferentes(a.objeto, b.objeto)) return false;
  return datas && orgao && objeto.parte >= 0.8;
}
