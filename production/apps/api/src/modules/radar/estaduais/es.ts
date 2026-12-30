import type { Aviso } from "../fonte.js";
import {
  data,
  decimalBr,
  encerrado,
  FonteEstadual,
  orcamento,
  type OpcoesEstadual,
} from "./base.js";
import { buscarHttps, Cliente, csv } from "./leitura.js";

/** Espírito Santo: CSVs do SIGA em dados.es.gov.br (CC BY). Sem edital: vem do PNCP. */
const PAGINA = "https://dados.es.gov.br/dataset/portal-da-transparencia-compras-publicas";
const RECURSOS = "https://dados.es.gov.br/dataset/ea970c7f-c524-45b0-a346-74ef5b1af218/resource/";
/** Os endereços são por ano: o de 2027 precisa ser descoberto na página. */
const ANO = 2026;
const ARQUIVOS = {
  licitacoes: `81ef2c9b-75e7-41e5-b92f-bdc1bde0fbfa/download/licitacoes-${ANO}.csv`,
  editais: `0ed878b2-b7fe-4410-b817-10f3730e2166/download/editais-${ANO}.csv`,
  lotes: `171dec0b-cf67-4846-a88c-79a52cb87ff8/download/lotes-${ANO}.csv`,
  itens: `0e0fa8a2-f613-4308-bffa-cecc96f2e344/download/itenslotes-${ANO}.csv`,
};
const MAX_ITENS = 500;

export class FonteEs extends FonteEstadual {
  readonly id = "es" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "ES",
      origens: ["https://dados.es.gov.br", "https://one.s3.es.gov.br"],
      buscar: opcoes.buscar ?? buscarHttps(),
      // Crawl-Delay do robots.txt.
      pausaMs: opcoes.pausaMs ?? 10_000,
    });
  }

  private async arquivo<K extends string>(
    nome: keyof typeof ARQUIVOS,
    colunas: readonly K[],
    signal: AbortSignal,
  ) {
    const r = await this.http.pedir(RECURSOS + ARQUIVOS[nome], signal);
    const modificado = Date.parse(r.headers.get("last-modified") ?? "");
    const linhas: Record<K, string>[] = [];
    const corpo = new Uint8Array(await r.arrayBuffer());
    for await (const l of csv([corpo], { sigla: "ES", separador: ";", colunas })) linhas.push(l);
    return { linhas, modificado };
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const licitacoes = await this.arquivo(
      "licitacoes",
      [
        "IdLicitacao",
        "NomeOrgao",
        "Modalidade",
        "NumeroProcesso",
        "DataCriacao",
        "DataAbertura",
        "Objeto",
        "Situacao",
      ],
      signal,
    );
    const editais = new Map(
      (
        await this.arquivo("editais", ["numero", "codigoLicitacao", "dataPublicacao"], signal)
      ).linhas.map((e) => [e.codigoLicitacao, e]),
    );
    const vivas = licitacoes.linhas.flatMap((l) => {
      if (encerrado(l.Situacao)) return [];
      const edital = editais.get(l.IdLicitacao);
      const publicacao = data(edital?.dataPublicacao || l.DataCriacao);
      const abertura = data(l.DataAbertura);
      return this.recente(publicacao?.dia ?? null, abertura?.dia ?? null)
        ? [{ l, edital, abertura }]
        : [];
    });
    const ids = new Set(vivas.map((v) => v.l.IdLicitacao));

    /** Lote repetido (nova rodada) vale só pela última repetição. */
    const lotes = new Map<string, { licitacao: string; repeticao: number; valor: number | null }>();
    if (ids.size)
      for (const x of (
        await this.arquivo(
          "lotes",
          ["IdLicitacao", "Repeticao", "CodigoLote", "ValorPrevisto"],
          signal,
        )
      ).linhas) {
        const repeticao = Number(x.Repeticao) || 0;
        if (!ids.has(x.IdLicitacao) || repeticao < (lotes.get(x.CodigoLote)?.repeticao ?? 0))
          continue;
        const valor = decimalBr(x.ValorPrevisto);
        lotes.set(x.CodigoLote, {
          licitacao: x.IdLicitacao,
          repeticao,
          valor: Number.isFinite(valor) ? valor : null,
        });
      }
    const itens = new Map<string, Aviso["itens"]>();
    if (lotes.size)
      for (const i of (
        await this.arquivo(
          "itens",
          ["CodigoLote", "DescricaoItemCompra", "ValorPrevistoTotal"],
          signal,
        )
      ).linhas) {
        const licitacao = lotes.get(i.CodigoLote)?.licitacao;
        if (!licitacao || !i.DescricaoItemCompra) continue;
        const lista = itens.get(licitacao) ?? [];
        if (lista.length < MAX_ITENS)
          lista.push({
            numero: lista.length + 1,
            descricao: i.DescricaoItemCompra,
            orcamento: orcamento(decimalBr(i.ValorPrevistoTotal)),
          });
        itens.set(licitacao, lista);
      }
    const total = new Map<string, number>();
    for (const x of lotes.values())
      total.set(x.licitacao, (total.get(x.licitacao) ?? 0) + (x.valor ?? 0));

    const dadosDe = new Date(
      Number.isFinite(licitacoes.modificado) ? licitacoes.modificado : this.agora().getTime(),
    ).toISOString();
    return vivas.map(({ l, edital, abertura }) =>
      this.aviso({
        chaveNativa: l.IdLicitacao,
        orgao: l.NomeOrgao,
        processo: l.NumeroProcesso || null,
        numero: edital?.numero || null,
        ano: Number(
          /\/(20\d\d)/.exec(edital?.numero ?? "")?.[1] ?? /^20\d\d/.exec(l.NumeroProcesso)?.[0],
        ),
        objeto: l.Objeto,
        modalidade: l.Modalidade,
        dadosDe,
        abertura: abertura?.instante ?? null,
        orcamento: orcamento(total.get(l.IdLicitacao)),
        itens: itens.get(l.IdLicitacao),
        link: PAGINA,
      }),
    );
  }
}
