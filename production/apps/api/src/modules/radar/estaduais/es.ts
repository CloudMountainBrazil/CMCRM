import { FonteErro, type Aviso } from "../fonte.js";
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
/** Cada ano tem o seu endereço, com identificador próprio: vêm dos links da página oficial. */
const LINK =
  /https:\/\/dados\.es\.gov\.br\/dataset\/[0-9a-f-]+\/resource\/[0-9a-f-]+\/download\/(licitacoes|editais|lotes|itenslotes)-(20\d\d)\.csv/g;
type Nome = "licitacoes" | "editais" | "lotes" | "itenslotes";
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
    endereco: string | undefined,
    colunas: readonly K[],
    signal: AbortSignal,
  ) {
    if (!endereco) return { linhas: [] as Record<K, string>[], modificado: Number.NaN };
    let resposta: Response | undefined;
    const corpo = await this.http.bytes(endereco, signal, undefined, (r) => (resposta = r));
    const r = resposta!;
    const modificado = Date.parse(r.headers.get("last-modified") ?? "");
    const linhas: Record<K, string>[] = [];
    for await (const l of csv([corpo], { sigla: "ES", separador: ";", colunas })) linhas.push(l);
    return { linhas, modificado };
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const pagina = (await this.http.bytes(PAGINA, signal)).toString("utf8");
    const enderecos = new Map<string, string>();
    for (const m of pagina.matchAll(LINK)) enderecos.set(`${m[1]}-${m[2]}`, m[0]);
    // Página sem nenhum link conhecido mudou de forma: não é "ano sem arquivo".
    if (!enderecos.size) throw new FonteErro("ES_SCHEMA");
    return this.porAno((ano) => this.doAno((n) => enderecos.get(`${n}-${ano}`), signal));
  }

  private async doAno(
    endereco: (nome: Nome) => string | undefined,
    signal: AbortSignal,
  ): Promise<Aviso[] | null> {
    if (!endereco("licitacoes")) return null;
    const licitacoes = await this.arquivo(
      endereco("licitacoes"),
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
        await this.arquivo(
          endereco("editais"),
          ["numero", "codigoLicitacao", "dataPublicacao"],
          signal,
        )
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
          endereco("lotes"),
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
          endereco("itenslotes"),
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
