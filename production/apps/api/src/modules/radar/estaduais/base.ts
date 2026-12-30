import { createHash } from "node:crypto";
import { chavesEstaduais } from "../chaves.js";
import {
  FonteErro,
  type Aviso,
  type Fonte,
  type FonteId,
  type Orcamento,
  type Pedido,
  type Situacao,
} from "../fonte.js";
import type { Buscar } from "./leitura.js";

const POR_PAGINA = 200;
const CACHE_MS = 3_600_000;
/** Publicado nos últimos dias ou com abertura por vir: o resto não é oportunidade. */
const DIAS_RECENTES = 30;

export interface OpcoesEstadual {
  buscar?: Buscar;
  pausaMs?: number;
  agora?: () => Date;
}

/**
 * Fonte estadual: o arquivo (ou a API) traz o ano inteiro; `carregar` devolve só o que interessa,
 * já normalizado e sem dado pessoal, e o motor recebe em páginas.
 */
export abstract class FonteEstadual implements Fonte {
  abstract readonly id: Exclude<FonteId, "pncp">;
  /** Arquivo diário: lê uma vez por dia. */
  readonly intervaloHoras = 24;
  private cache: { ate: number; avisos: Promise<Aviso[]> } | null = null;
  /** Ano corrente cujo arquivo a fonte ainda não publicou. */
  private semArquivo: number | null = null;
  protected readonly agora: () => Date;

  constructor(opcoes: OpcoesEstadual = {}) {
    this.agora = opcoes.agora ?? (() => new Date());
  }

  protected abstract carregar(signal: AbortSignal): Promise<Aviso[]>;

  /** Edital que depende de um pedido a mais por certame. */
  protected async detalhar(aviso: Aviso, _signal: AbortSignal): Promise<Aviso> {
    return aviso;
  }

  /**
   * Fonte separada por ano: lê o corrente e o anterior (processo do ano que passou segue aberto na
   * virada). `ler` devolve null quando o ano não foi publicado; sem nenhum dos dois, é erro e a
   * última carga fica.
   */
  protected async porAno(ler: (ano: number) => Promise<Aviso[] | null>): Promise<Aviso[]> {
    const sigla = this.id.toUpperCase();
    // Ano no horário de Brasília.
    const atual = new Date(this.agora().getTime() - 3 * 3_600_000).getUTCFullYear();
    const tentar = async (ano: number) => {
      try {
        return await ler(ano);
      } catch (err) {
        if (err instanceof FonteErro && err.codigo === `${sigla}_HTTP_404`) return null;
        throw err;
      }
    };
    const novo = await tentar(atual);
    const velho = await tentar(atual - 1);
    if (!novo && !velho) throw new FonteErro(`${sigla}_SEM_ARQUIVO_${atual}`);
    this.semArquivo = novo ? null : atual;
    const porReferencia = new Map<string, Aviso>();
    for (const a of [...(velho ?? []), ...(novo ?? [])]) porReferencia.set(a.referencia, a);
    return [...porReferencia.values()];
  }

  async ler(p: Pedido, sinal: AbortSignal) {
    if (!this.cache || (p.pagina === 1 && this.cache.ate < Date.now())) {
      // A carga de um arquivo grande passa do prazo de uma passagem: segue sozinha e a próxima colhe.
      const avisos = this.carregar(AbortSignal.timeout(3_000_000));
      const cache = { ate: Number.POSITIVE_INFINITY, avisos };
      this.cache = cache;
      avisos.then(
        () => (cache.ate = Date.now() + CACHE_MS),
        () => (this.cache = null),
      );
    }
    const sigla = this.id.toUpperCase();
    let prazo: NodeJS.Timeout | undefined;
    const avisos = await Promise.race([
      this.cache.avisos,
      new Promise<never>((_, reject) => {
        const desistir = () => reject(new FonteErro(`${sigla}_CARREGANDO`, 120));
        prazo = setTimeout(desistir, 100_000);
        sinal.addEventListener("abort", desistir, { once: true });
      }),
    ]).finally(() => clearTimeout(prazo));
    const inicio = (p.pagina - 1) * POR_PAGINA;
    // Linha sem órgão não identifica certame: não entra.
    const validos = avisos.filter((a) => a.orgao);
    return {
      lidas: validos
        .slice(inicio, inicio + POR_PAGINA)
        .map((a) => ({ referencia: a.referencia, bruto: a as unknown })),
      mais: validos.length > inicio + POR_PAGINA,
      aviso: this.semArquivo ? `${sigla}_SEM_ARQUIVO_${this.semArquivo}` : undefined,
    };
  }

  normalizar(bruto: unknown): Aviso {
    const a = bruto as Partial<Aviso> | null;
    if (!a?.referencia?.startsWith(this.id + ":") || !a.orgao || !a.atualizadoEm || !a.versao)
      throw new FonteErro(`${this.id.toUpperCase()}_SCHEMA`);
    return structuredClone(a) as Aviso;
  }

  async completar(bruto: unknown, _parcial: unknown, sinal: AbortSignal) {
    return { aviso: await this.detalhar(this.normalizar(bruto), sinal) };
  }

  protected recente(publicacao: string | null, abertura: string | null): boolean {
    const hoje = this.agora();
    const corte = new Date(hoje.getTime() - DIAS_RECENTES * 86_400_000).toISOString().slice(0, 10);
    return (
      (!!publicacao && publicacao >= corte) ||
      (!!abertura && abertura >= hoje.toISOString().slice(0, 10))
    );
  }

  /** Monta o aviso comum: apelido com o prefixo da fonte, chaves da ficha e versão do conteúdo. */
  protected aviso(x: {
    chaveNativa: string;
    orgao: string;
    cnpj?: string | null;
    processo: string | null;
    numero: string | null;
    ano: number;
    objeto: string;
    modalidade: string;
    situacao?: string;
    dadosDe: string;
    encerramento?: string | null;
    abertura?: string | null;
    orcamento: Orcamento;
    itens?: Aviso["itens"];
    arquivos?: Aviso["arquivos"];
    link: string;
    controlePncp?: string | null;
    idSiga?: string;
    processoSei?: string | null;
  }): Aviso {
    const uf = this.id.toUpperCase();
    const base = {
      referencia: `${this.id}:${x.chaveNativa}`,
      orgao: x.orgao.slice(0, 500),
      cnpj: x.cnpj || null,
      processo: x.processo?.slice(0, 300) || null,
      numero: x.numero?.slice(0, 300) || null,
      ano: x.ano,
      objeto: (x.objeto || "Objeto não informado pela fonte").slice(0, 100_000),
      uf,
      modalidade: modalidade(x.modalidade),
      situacao: situacao(x.situacao ?? ""),
      encerramento: x.encerramento ?? null,
      abertura: x.abertura ?? null,
      sessao: null,
      fuso: `Fonte sem fuso, lida como hora local de ${uf}`,
      orcamento: x.orcamento,
      itens: x.itens ?? [],
      arquivos: x.arquivos ?? [],
      link: x.link,
    };
    const versao = createHash("sha256").update(JSON.stringify(base)).digest("hex").slice(0, 32);
    return {
      ...base,
      ...chavesEstaduais({ ...base, ...x, uf }),
      // Sem marca de alteração por linha: vale a data dos dados da fonte.
      atualizadoEm: x.dadosDe,
      versao,
    };
  }
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Código de modalidade do PNCP; 0 = a fonte usa uma que não tem equivalente conhecido. */
export function modalidade(texto: string): number {
  const t = semAcento(texto);
  const presencial = t.includes("presencial");
  if (t.includes("dispensa")) return 8;
  if (t.includes("inexig")) return 9;
  if (t.includes("preg")) return presencial ? 7 : 6;
  if (t.includes("concorr")) return presencial ? 5 : 4;
  if (t.includes("leil")) return presencial ? 13 : 1;
  if (t.includes("concurso")) return 3;
  if (t.includes("credenc")) return 12;
  return 0;
}

export function situacao(texto: string): Situacao {
  const t = semAcento(texto);
  if (t.includes("revog")) return "revogada";
  if (t.includes("anulad")) return "anulada";
  if (t.includes("suspens")) return "suspensa";
  return "divulgada";
}

/** Certame já decidido não é oportunidade. */
export const encerrado = (texto: string) =>
  /encerr|homolog|adjudic|fracass|desert|conclu|cancel/.test(semAcento(texto));

/** Só valor positivo conta: zero e vazio nessas fontes não dizem se é sigiloso. */
export function orcamento(valor: number | null | undefined): Orcamento {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0
    ? { situacao: "informado", valor: Math.round(valor * 100) / 100 }
    : { situacao: "desconhecido", valor: null };
}

export const decimalBr = (s: string) => Number(s.replace(/\./g, "").replace(",", ".") || "x");

/** "dd/mm/aaaa hh:mm:ss" ou "aaaa-mm-dd" para "aaaa-mm-dd" e hora local -03:00. */
export function data(s: string | null | undefined): { dia: string; instante: string } | null {
  const t = (s ?? "").trim();
  const br = /^(\d\d)\/(\d\d)\/(\d{4})(?: (\d\d:\d\d(?::\d\d)?))?/.exec(t);
  const iso = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?))?/.exec(t);
  const dia = br ? `${br[3]}-${br[2]}-${br[1]}` : iso?.[1];
  if (!dia) return null;
  const quando = new Date(`${dia}T${br?.[4] ?? iso?.[2] ?? "00:00"}-03:00`);
  return Number.isNaN(quando.getTime()) ? null : { dia, instante: quando.toISOString() };
}
