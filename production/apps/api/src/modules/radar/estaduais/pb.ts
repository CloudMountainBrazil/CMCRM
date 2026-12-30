import { FonteErro, type Aviso } from "../fonte.js";
import { data, encerrado, FonteEstadual, orcamento, type OpcoesEstadual } from "./base.js";
import { buscarHttps, Cliente } from "./leitura.js";

/**
 * Paraíba: API de dados abertos (CC BY 4.0). O edital fica só como LINK: os servidores de arquivo
 * recusam robôs (robots.txt), então nada é pedido a eles.
 */
const API = "https://api.dados.pb.gov.br/api/v1/compras/";

const MAX_ITENS = 500;

type Linha = Record<string, unknown>;
const texto = (x: unknown) => (typeof x === "string" ? x.trim() : "");

export class FontePb extends FonteEstadual {
  readonly id = "pb" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "PB",
      origens: ["https://api.dados.pb.gov.br"],
      buscar: opcoes.buscar ?? buscarHttps(),
      pausaMs: opcoes.pausaMs ?? 2000,
    });
  }

  private async todas(caminho: string, ano: number, signal: AbortSignal): Promise<Linha[]> {
    const linhas: Linha[] = [];
    for (let pagina = 1, total = 1; pagina <= total; pagina++) {
      const r = (await this.http.json(
        `${API}${caminho}?ano=${ano}&page=${pagina}&per_page=1000`,
        signal,
      )) as { dados?: unknown; paginacao?: { total_paginas?: number } } | null;
      if (!Array.isArray(r?.dados) || !Number.isInteger(r.paginacao?.total_paginas))
        throw new FonteErro("PB_SCHEMA");
      total = Math.min(r.paginacao!.total_paginas!, 200);
      linhas.push(...(r.dados as Linha[]));
    }
    return linhas;
  }

  /** Só descrição, quantidade e valor: o fornecedor que vem na mesma linha não sai daqui. */
  private async itens(processos: Set<string>, ano: number, signal: AbortSignal) {
    const itens = new Map<string, Map<string, Aviso["itens"][number]>>();
    for (const i of await this.todas("itens_contratacoes", ano, signal)) {
      const processo = texto(i.nuProcesso);
      const descricao = texto(i.descricao);
      if (!processos.has(processo) || !descricao) continue;
      const lista = itens.get(processo) ?? new Map<string, Aviso["itens"][number]>();
      // O mesmo item volta uma vez por fornecedor da ata.
      const chave = `${descricao}|${String(i.quantidade)}`;
      if (lista.size < MAX_ITENS && !lista.has(chave))
        lista.set(chave, {
          numero: lista.size + 1,
          descricao,
          orcamento: orcamento(i.valorTotalEstimado as number),
        });
      itens.set(processo, lista);
    }
    return itens;
  }

  protected carregar(signal: AbortSignal): Promise<Aviso[]> {
    return this.porAno((ano) => this.doAno(ano, signal));
  }

  private async doAno(ano: number, signal: AbortSignal): Promise<Aviso[] | null> {
    const linhas = await this.todas("contratacoes", ano, signal);
    if (!linhas.length) return null;
    if (!["numeroProcesso", "tipoDocumento", "urlPncp", "nomeOrgao"].every((c) => c in linhas[0]!))
      throw new FonteErro("PB_COLUNAS");
    const dadosDe = linhas.reduce((m, l) => {
      const d = data(texto(l.dataCriacao))?.instante;
      return d && d > m ? d : m;
    }, "1970-01-01T00:00:00.000Z");

    const vivas = linhas.filter((l) => {
      // Atos de contratação direta, adesões e termos de referência não são edital.
      if (texto(l.tipoDocumento) !== "EDITAL" || encerrado(texto(l.situacao))) return false;
      const criacao = data(texto(l.dataCriacao));
      return this.recente(criacao?.dia ?? null, data(texto(l.dataAbertura))?.dia ?? null);
    });
    const itens = vivas.length
      ? await this.itens(new Set(vivas.map((l) => texto(l.numeroProcesso))), ano, signal)
      : new Map<string, Map<string, Aviso["itens"][number]>>();

    return vivas.map((l) => {
      const abertura = data(texto(l.dataAbertura));
      const processo = texto(l.numeroProcesso);
      const numero = texto(l.numeroLicitacao) || null;
      const pncp = /\/editais\/(\d{14})\/(\d{4})\/(\d+)$/.exec(texto(l.urlPncp));
      const edital = texto(l.urlEdital);
      return this.aviso({
        chaveNativa: processo,
        orgao: texto(l.nomeOrgao),
        processo,
        numero,
        ano: Number(/\/(20\d\d)/.exec(numero ?? "")?.[1] ?? /20\d\d$/.exec(processo)?.[0]),
        objeto: texto(l.objeto),
        modalidade: texto(l.modalidade),
        situacao: texto(l.situacao),
        dadosDe,
        abertura: abertura?.instante ?? null,
        orcamento: orcamento(l.valorEstimado as number),
        arquivos: /^https?:\/\//.test(edital)
          ? [{ numero: 1, nome: "Edital (abrir no portal)", url: edital, data: dadosDe }]
          : [],
        link: texto(l.urlContratacao) || "https://dados.pb.gov.br/",
        controlePncp:
          pncp && Number(pncp[1]) ? `${pncp[1]}-1-${pncp[3]!.padStart(6, "0")}/${pncp[2]}` : null,
        itens: [...(itens.get(processo)?.values() ?? [])],
      });
    });
  }
}
