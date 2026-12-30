import { FonteErro, type Aviso } from "../fonte.js";
import { data, encerrado, FonteEstadual, orcamento, type OpcoesEstadual } from "./base.js";
import { buscarHttps, Cliente } from "./leitura.js";

/**
 * Paraíba: API de dados abertos (CC BY 4.0). O edital fica só como LINK: os servidores de arquivo
 * recusam robôs (robots.txt), então nada é pedido a eles.
 */
const API = "https://api.dados.pb.gov.br/api/v1/compras/";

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

  private async todas(caminho: string, signal: AbortSignal): Promise<Linha[]> {
    const linhas: Linha[] = [];
    for (let pagina = 1, total = 1; pagina <= total; pagina++) {
      const r = (await this.http.json(
        `${API}${caminho}?ano=${this.agora().getUTCFullYear()}&page=${pagina}&per_page=1000`,
        signal,
      )) as { dados?: unknown; paginacao?: { total_paginas?: number } } | null;
      if (!Array.isArray(r?.dados) || !Number.isInteger(r.paginacao?.total_paginas))
        throw new FonteErro("PB_SCHEMA");
      total = Math.min(r.paginacao!.total_paginas!, 200);
      linhas.push(...(r.dados as Linha[]));
    }
    return linhas;
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const linhas = await this.todas("contratacoes", signal);
    if (
      linhas.length &&
      !["numeroProcesso", "tipoDocumento", "urlPncp", "nomeOrgao"].every((c) => c in linhas[0]!)
    )
      throw new FonteErro("PB_COLUNAS");
    // Itens ficam de fora: em 30/12/2026 nenhum edital aberto os tinha (só certame já decidido).
    const dadosDe = linhas.reduce((m, l) => {
      const d = data(texto(l.dataCriacao))?.instante;
      return d && d > m ? d : m;
    }, "1970-01-01T00:00:00.000Z");

    return linhas.flatMap((l) => {
      // Atos de contratação direta, adesões e termos de referência não são edital.
      if (texto(l.tipoDocumento) !== "EDITAL" || encerrado(texto(l.situacao))) return [];
      const criacao = data(texto(l.dataCriacao));
      const abertura = data(texto(l.dataAbertura));
      if (!this.recente(criacao?.dia ?? null, abertura?.dia ?? null)) return [];
      const processo = texto(l.numeroProcesso);
      const numero = texto(l.numeroLicitacao) || null;
      const pncp = /\/editais\/(\d{14})\/(\d{4})\/(\d+)$/.exec(texto(l.urlPncp));
      const edital = texto(l.urlEdital);
      return [
        this.aviso({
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
        }),
      ];
    });
  }
}
