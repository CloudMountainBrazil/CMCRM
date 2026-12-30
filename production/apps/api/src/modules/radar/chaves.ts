/**
 * Chaves de reconhecimento do mesmo certame entre o PNCP e as fontes estaduais (FONTES-NATIVAS).
 * `chaves` são as EXATAS da ficha: com um só certame candidato, unem. `indicios` são semelhança
 * parcial: nunca unem, só abrem "pode ser a mesma licitação". Sem número de processo, nenhuma das duas.
 */
export interface Chaves {
  chaves: string[];
  indicios: string[];
}

export const digitos = (s: string | null | undefined) =>
  (s ?? "").replace(/\D/g, "").replace(/^0+/, "");

const limpo = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** Tira a rodada do SIGA do RJ ("PE0113/26 R2"). */
function semRodada(numero: string) {
  const partes = numero.trim().split(/\s+/);
  return partes.length > 1 && /^R\d+$/i.test(partes.at(-1)!)
    ? partes.slice(0, -1).join(" ")
    : numero.trim();
}

/** Tira o ano depois da barra, com a republicação do PNCP ("/2026-1"). */
function semAno(numero: string, ano: number) {
  const i = numero.lastIndexOf("/");
  if (i < 0) return numero;
  const [sufixo] = numero
    .slice(i + 1)
    .trim()
    .split("-");
  const doAno = sufixo === String(ano) || sufixo === String(ano % 100).padStart(2, "0");
  return doAno ? numero.slice(0, i).trim() : numero;
}

/** Inteiro do número da compra sem o ano: "0589/2026", "19180PE2182026", "25000-021", "PE0113/26 R2". */
export function num(numero: string | null | undefined, ano: number): string {
  let d =
    semAno(semRodada(numero ?? ""), ano)
      .match(/\d+/g)
      ?.at(-1) ?? "";
  if (d.length > 4 && d.endsWith(String(ano))) d = d.slice(0, -4);
  return d.replace(/^0+/, "");
}

/** Número-base do SIGA do RJ: a nova rodada (R1, R2) é o mesmo certame. */
const baseRj = (numero: string) =>
  limpo(semRodada(numero).replace(/\/\d{2,4}$/, "")).replace(/(^|[A-Z])0+(?=\d)/g, "$1");

/** "Processo de Aquisição" do SIMPAS: órgão, unidade, tipo, número e ano. "005/2026" não é um. */
const SIMPAS = /^\d{5}[A-Z]{2}\d{7,}$/;

export const processoEs = (s: string | null | undefined) =>
  /(?<![A-Z0-9])20\d\d-[A-Z0-9]{5}(?![A-Z0-9])/.exec((s ?? "").toUpperCase())?.[0] ?? null;

export interface Identidade {
  uf: string;
  cnpj: string | null;
  processo: string | null;
  numero: string | null;
  ano: number;
}

/** Primeiro número do processo de PE; há publicação com o ano grudado ("07822026.AC-19..."). */
function primeiroNumero(processo: string, ano: number) {
  let d = /\d+/.exec(processo)?.[0] ?? "";
  if (d.length >= 7 && d.endsWith(String(ano))) d = d.slice(0, -4);
  return d.replace(/^0+/, "");
}

/** Indício comum: mesmo processo no mesmo estado. */
function porProcesso(x: Identidade): string[] {
  const es = x.uf === "ES" ? processoEs(x.processo) : null;
  const p = es ?? digitos(x.processo);
  return es || p.length >= 6 ? [`${x.uf}~${p}`] : [];
}

/** Lado PNCP. Só para órgão da esfera estadual (as fichas são dos portais estaduais). */
export function chavesPncp(
  x: Identidade & { controle: string; linkOrigem: string | null },
): Chaves {
  const chaves: string[] = [];
  const indicios = porProcesso(x);
  if (!digitos(x.processo)) return { chaves, indicios: [] };
  const n = num(x.numero, x.ano);
  const p = digitos(x.processo);
  if (x.uf === "RS" && x.cnpj && n) chaves.push(`rs:${x.cnpj}:${p}:${n}:${x.ano}`);
  if (x.uf === "PB") chaves.push(`pb:ctrl:${x.controle}`);
  if (x.uf === "PE" && x.cnpj) {
    const p1 = primeiroNumero(x.processo!, x.ano);
    const noProcesso = /(?:PE|CE)\.?(\d+)/i.exec(x.processo!)?.[1]?.replace(/^0+/, "");
    for (const k of new Set([n, noProcesso].filter(Boolean))) {
      if (!p1) break;
      chaves.push(`pe:${x.cnpj}:${p1}:${k}:${x.ano}`);
      indicios.push(`pe~${x.cnpj.slice(0, 8)}:${p1}:${k}:${x.ano}`);
    }
  }
  if (x.uf === "BA" && x.numero) {
    if (SIMPAS.test(limpo(x.numero))) chaves.push(`ba:proc:${limpo(x.numero)}`);
    if (n) chaves.push(`ba:sei:${p}:${n}:${x.ano}`);
  }
  if (x.uf === "RJ") {
    const id = /[?&]idLic=(\d+)/i.exec(x.linkOrigem ?? "")?.[1];
    if (id) chaves.push(`rj:id:${id}`);
    if (x.cnpj === "42498600000171" && x.numero)
      chaves.push(`rj:${p}:${baseRj(x.numero)}:${x.ano}`);
  }
  if (x.uf === "ES" && processoEs(x.processo) && n)
    chaves.push(`es:${processoEs(x.processo)}:${n}`);
  return { chaves, indicios };
}

/** Lado estadual: mesmas chaves, a partir dos campos de cada arquivo. */
export function chavesEstaduais(
  x: Identidade & { controlePncp?: string | null; idSiga?: string; processoSei?: string | null },
): Chaves {
  const indicios = porProcesso(x);
  const chaves: string[] = [];
  if (!digitos(x.processo)) return { chaves, indicios: [] };
  const n = num(x.numero, x.ano);
  const p = digitos(x.processo);
  if (x.uf === "RS" && x.cnpj && n) chaves.push(`rs:${x.cnpj}:${p}:${n}:${x.ano}`);
  if (x.uf === "PB" && x.controlePncp) chaves.push(`pb:ctrl:${x.controlePncp}`);
  if (x.uf === "PE" && x.cnpj) {
    const p1 = primeiroNumero(x.processo!, x.ano);
    if (p1 && n) {
      chaves.push(`pe:${x.cnpj}:${p1}:${n}:${x.ano}`);
      indicios.push(`pe~${x.cnpj.slice(0, 8)}:${p1}:${n}:${x.ano}`);
    }
  }
  if (x.uf === "BA" && x.numero) {
    if (SIMPAS.test(limpo(x.numero))) chaves.push(`ba:proc:${limpo(x.numero)}`);
    const sei = digitos(x.processoSei);
    if (sei && n) chaves.push(`ba:sei:${sei}:${n}:${x.ano}`);
  }
  if (x.uf === "RJ") {
    if (x.idSiga) chaves.push(`rj:id:${x.idSiga}`);
    if (x.numero) chaves.push(`rj:${p}:${baseRj(x.numero)}:${x.ano}`);
  }
  if (x.uf === "ES" && processoEs(x.processo) && n)
    chaves.push(`es:${processoEs(x.processo)}:${n}`);
  return { chaves, indicios };
}
