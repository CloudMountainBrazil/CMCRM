import { ApiError, apiGet, apiPost } from "./client.js";

export type Grupo = "decidir" | "lead" | "radar" | "arquivo" | "mudancas" | "todas";
export type TipoDeData = "proposta" | "abertura" | "sessao";

export interface Orcamento {
  situacao: "informado" | "zero" | "sigiloso" | "desconhecido";
  valor: number | null;
}
export interface FonteDaLicitacao {
  fonte: string;
  referencia: string;
  dadosDe: string;
  /** O que os termos da fonte pedem para citar; nulo no que foi digitado. */
  atribuicao?: string | null;
  licenca?: string | null;
}
export interface LicitacaoResumo {
  id: string;
  bidId: string;
  sequence: number;
  objeto: string;
  orgao: string;
  cnpj: string | null;
  processo: string | null;
  numero: string | null;
  ano: number;
  uf: string;
  situacao: "divulgada" | "revogada" | "anulada" | "suspensa";
  prazoProposta: string | null;
  abertura: string | null;
  sessao: string | null;
  orcamento: Orcamento;
  link: string;
  aderencia: { score: number; motivos: string[]; valorAderente: number | null };
  grupo: string;
  decisao: string | null;
  leadId: string | null;
  leadStatus: string | null;
  empresaId: string | null;
  empresa: string | null;
  oportunidadeId: string | null;
  responsavel: string | null;
  temDuvida: boolean;
  mudou: boolean;
  fontes: FonteDaLicitacao[];
  conferidoEm: string;
}
export interface LicitacaoLista {
  itens: LicitacaoResumo[];
  total: number;
  porPagina: number;
  contagem: Record<Grupo, number>;
  podeSeparar: boolean;
}
export interface LoteDaLicitacao {
  numero: number;
  descricao: string;
  orcamento: Orcamento;
  atende: string | null;
  valorConvertido: number | null;
  separado: { responsavel: string | null; motivo: string | null; leadId: string | null } | null;
}
export interface Licitacao extends LicitacaoResumo {
  itens: LoteDaLicitacao[];
  arquivos: {
    numero: number;
    nome: string;
    url: string;
    data: string;
    documentoId: string | null;
  }[];
  lembretes: {
    kind: TipoDeData;
    data: string;
    manual: boolean;
    estado: "ativo" | "suspenso" | "cancelado";
    ajustadaPor: string | null;
    ajustadaEm: string;
  }[];
  previsao: { data: string | null; manual: boolean } | null;
  fuso: string;
  mudancas: string[];
  versoes: { sequence: number; em: string }[];
  podeSeparar: boolean;
  /** Proposta liberada que dá o valor da oportunidade; `null` sem ela. */
  propostaLiberada: {
    id: string;
    versao: number;
    total: number;
    menorQueAnterior: boolean;
    queda: number;
    jaJustificou: string[];
  } | null;
}
export interface LadoDoPar {
  bidId: string;
  orgao: string;
  processo: string | null;
  numero: string | null;
  ano: number;
  titulo: string | null;
  fontes: string[];
  leadId: string | null;
  leadArquivado: boolean;
  oportunidadeId: string | null;
  responsavel: string | null;
}
export interface CampoComparado {
  campo: string;
  rotulo: string;
  a: string | number | null;
  b: string | number | null;
  resultado: "igual" | "diferente" | "sem-dado";
}
export interface Pares {
  pares: { id: string; a: LadoDoPar; b: LadoDoPar; campos: CampoComparado[] }[];
  decididos: {
    id: string;
    tipo: "juntadas" | "separadas";
    a: LadoDoPar;
    b: LadoDoPar;
    quem: string | null;
    em: string;
  }[];
}
export interface LicitacaoInformada {
  orgao: string;
  cnpj?: string;
  processo?: string;
  numero?: string;
  ano: number;
  objeto?: string;
  valor?: number;
  prazo?: string;
}
/** Lead de certame parecido ou igual, devolvido quando o servidor recusa criar o segundo. */
export interface CandidatoDeLicitacao {
  bidId: string;
  orgao: string;
  processo: string | null;
  numero: string | null;
  ano: number;
  responsavel: string | null;
  /** Só vem quando quem pediu alcança o lead. */
  leadId?: string;
  naOportunidade?: boolean;
}

export function candidatosDoErro(
  erro: unknown,
): { code: string; candidates: CandidatoDeLicitacao[] } | null {
  if (!(erro instanceof ApiError) || erro.status !== 409) return null;
  const corpo = erro.details as { code?: string; candidates?: CandidatoDeLicitacao[] } | undefined;
  return corpo?.code?.startsWith("BID_")
    ? { code: corpo.code, candidates: corpo.candidates ?? [] }
    : null;
}

export const listarLicitacoes = (group: Grupo, q: string, page: number): Promise<LicitacaoLista> =>
  apiGet(`/licitacoes?${new URLSearchParams({ group, q, page: String(page) }).toString()}`);
export const verLicitacao = (id: string): Promise<Licitacao> => apiGet(`/licitacoes/${id}`);
export const decidirLicitacao = (
  id: string,
  sequence: number,
  accept: boolean,
): Promise<{ leadId: string | null }> => apiPost(`/licitacoes/${id}/decisao`, { sequence, accept });
export const darCiencia = (id: string, sequence: number) =>
  apiPost(`/licitacoes/${id}/ciencia`, { sequence });
export const ajustarData = (id: string, sequence: number, kind: TipoDeData, date: string | null) =>
  apiPost(`/licitacoes/${id}/data`, { sequence, kind, date });
export const separarLote = (
  id: string,
  dados: {
    sequence: number;
    item: number;
    reason: string;
    ownerId: string;
    originValue?: number;
    proposalWithoutLot?: string;
  },
): Promise<{ leadId: string }> => apiPost(`/licitacoes/${id}/separar`, dados);
export const copiarArquivo = (id: string, sequence: number, numero: number) =>
  apiPost(`/licitacoes/${id}/pdf`, { sequence, number: numero });
export const listarPares = (): Promise<Pares> => apiGet("/licitacoes/pares");
export const decidirPar = (id: string, same: boolean) =>
  apiPost(`/licitacoes/pares/${id}/decisao`, { same });
export const desfazerPar = (id: string) => apiPost(`/licitacoes/pares/${id}/desfazer`, {});
export const vincularLicitacao = (
  leadId: string,
  bid: LicitacaoInformada,
  distinctFrom?: string[],
) => apiPost("/licitacoes/vincular", { leadId, bid, distinctFrom });
