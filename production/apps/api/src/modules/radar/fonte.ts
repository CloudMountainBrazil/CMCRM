import type { FonteDoCertame } from "db";

/**
 * Contrato comum de FONTE de licitações. Uma fonte nova (as estaduais, L8E) só implementa `Fonte`
 * e entra na lista de `FONTES` do módulo: janela, retomada, pendência por edital, espera, registro
 * do certame, aderência e avisos são do motor (`radar.job.ts` e `radar.service.ts`).
 */
export type FonteId = Extract<FonteDoCertame, "pncp" | "rs" | "pb" | "pe" | "ba" | "rj" | "es">;

export type Situacao = "divulgada" | "revogada" | "anulada" | "suspensa";

/** Sigiloso, desconhecido e zero são coisas diferentes (R3-9C-A06). */
export interface Orcamento {
  situacao: "informado" | "zero" | "sigiloso" | "desconhecido";
  valor: number | null;
}

export interface Item {
  numero: number;
  descricao: string;
  orcamento: Orcamento;
}

/** Edital normalizado, igual para toda fonte. */
export interface Aviso {
  /** Identificador da publicação na própria fonte. É apelido, nunca a identidade do certame. */
  referencia: string;
  orgao: string;
  cnpj: string | null;
  processo: string | null;
  numero: string | null;
  ano: number;
  objeto: string;
  uf: string;
  modalidade: number;
  situacao: Situacao;
  atualizadoEm: string;
  /** Prazo de proposta, abertura de propostas e sessão são datas distintas (R3-9C-A05). */
  encerramento: string | null;
  abertura: string | null;
  /** Sessão só quando a fonte a informa; nunca deduzida da abertura. */
  sessao: string | null;
  /** Como o fuso das datas foi interpretado. */
  fuso: string;
  orcamento: Orcamento;
  itens: Item[];
  arquivos: { numero: number; nome: string; url: string; data: string }[];
  link: string;
  /** Fonte estadual: versão do conteúdo (as publicações dela não têm marca de alteração). */
  versao?: string;
  /** Chaves exatas e indícios para reconhecer o mesmo certame noutra fonte (`chaves.ts`). */
  chaves?: string[];
  indicios?: string[];
  /** PNCP: unidade compradora e sistema que publicou (separam compras de um mesmo processo). */
  unidade?: string | null;
  sistema?: string | null;
  /** Preenchidas pelo motor ao guardar. */
  fonte?: FonteId;
  atribuicao?: string;
  licenca?: string;
}

export interface Pedido {
  uf: string;
  modalidade: number;
  /** AAAA-MM-DD */
  inicio: string;
  fim: string;
  pagina: number;
}

export interface Lida {
  referencia: string;
  bruto: unknown;
}

export interface Fonte {
  readonly id: FonteId;
  /** Fonte que entrega o arquivo inteiro: de quantas em quantas horas reler (sem janela de datas). */
  readonly intervaloHoras?: number;
  /** Lê o que é novo ou mudou na janela, uma página por vez. */
  ler(
    pedido: Pedido,
    sinal: AbortSignal,
  ): Promise<{ lidas: Lida[]; mais: boolean; aviso?: string }>;
  /** Normaliza sem rede: cabeçalho do edital, ainda sem itens e arquivos. */
  normalizar(bruto: unknown): Aviso;
  /**
   * Completa o edital em blocos. `parcial` é o que o bloco anterior devolveu (guardado no banco),
   * para a leitura longa retomar. Só devolve `aviso` com prova de que todos os itens vieram.
   */
  completar(
    bruto: unknown,
    parcial: unknown,
    sinal: AbortSignal,
  ): Promise<{ aviso: Aviso } | { parcial: unknown }>;
}

/** Falha com aviso: código curto, sem resposta crua, e a espera que a fonte pediu. */
export class FonteErro extends Error {
  constructor(
    readonly codigo: string,
    readonly esperarSegundos: number | null = null,
  ) {
    super(codigo);
  }
}

export const FONTES = Symbol("FONTES_DO_RADAR");
