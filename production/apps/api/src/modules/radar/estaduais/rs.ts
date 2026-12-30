import type { Aviso } from "../fonte.js";
import { data, FonteEstadual, orcamento, type OpcoesEstadual } from "./base.js";
import { abrirZip, buscarHttps, Cliente, csv, type Zip } from "./leitura.js";

/** Rio Grande do Sul: LicitaCon do TCE-RS (cadastro no Tribunal, não o portal Compras RS). */
const BASE = "https://dados.tce.rs.gov.br/dados/";
const MODALIDADES: Record<string, string> = {
  PCE: "pregão eletrônico",
  PCP: "pregão presencial",
  CCE: "concorrência eletrônica",
  PRD: "dispensa",
  PDE: "dispensa",
};
/** A Central de Licitações não vem no arquivo de órgãos (FONTES-NATIVAS, RS). */
const SEM_CADASTRO: Record<string, string> = { "88370": "87958658000199" };
const MAX_ITENS = 500;
const CHAVE = ["CD_ORGAO", "NR_LICITACAO", "ANO_LICITACAO", "CD_TIPO_MODALIDADE"] as const;
const chave = (l: Record<(typeof CHAVE)[number], string>) => CHAVE.map((c) => l[c]).join("-");

export class FonteRs extends FonteEstadual {
  readonly id = "rs" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "RS",
      origens: ["https://dados.tce.rs.gov.br"],
      buscar: opcoes.buscar ?? buscarHttps(),
      // Crawl-Delay do robots.txt.
      pausaMs: opcoes.pausaMs ?? 10_000,
    });
  }

  private linhas<K extends string>(zip: Zip, nome: string, colunas: readonly K[], s: AbortSignal) {
    return csv(zip.abrir(nome, s), { sigla: "RS", separador: ",", colunas });
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const orgaos = new Map<string, string>();
    const lista = await this.http.bytes(BASE + "auxiliar/orgaos_auditados_rs.csv", signal);
    for await (const o of csv([lista], {
      sigla: "RS",
      separador: ",",
      colunas: ["CD_ORGAO", "ESFERA", "CNPJ"],
    }))
      if (o.ESFERA === "ESTADUAL") orgaos.set(o.CD_ORGAO, o.CNPJ ? o.CNPJ.padStart(14, "0") : "");
    for (const [codigo, cnpj] of Object.entries(SEM_CADASTRO)) orgaos.set(codigo, cnpj);
    return this.porAno((ano) => this.doAno(ano, orgaos, signal));
  }

  private async doAno(
    ano: number,
    orgaos: Map<string, string>,
    signal: AbortSignal,
  ): Promise<Aviso[]> {
    const zip = await abrirZip(
      this.http,
      `${BASE}licitacon/licitacao/ano/${ano}.csv.zip`,
      "RS",
      signal,
    );
    const abertas = [];
    for await (const l of this.linhas(
      zip,
      "licitacao.csv",
      [
        ...CHAVE,
        "NM_ORGAO",
        "NR_PROCESSO",
        "DS_OBJETO",
        "VL_LICITACAO",
        "BL_ORCAMENTO_SIGILOSO",
        "DT_ABERTURA",
        "CD_TIPO_FASE_ATUAL",
        "LINK_LICITACON_CIDADAO",
      ],
      signal,
    ))
      // EPU, HAP e PUB são certames em andamento; só ADH (adjudicação e homologação) já decidiu.
      if (orgaos.has(l.CD_ORGAO) && l.CD_TIPO_FASE_ATUAL !== "ADH") abertas.push(l);

    const publicadas = new Map<string, string>();
    const vivas = new Set(abertas.map(chave));
    for await (const e of this.linhas(
      zip,
      "evento_lic.csv",
      [...CHAVE, "CD_TIPO_EVENTO", "DT_EVENTO"],
      signal,
    )) {
      const k = chave(e);
      const dia = data(e.DT_EVENTO)?.dia;
      // No dado real a publicação do edital sai como PUE (ou PUB).
      if (
        (e.CD_TIPO_EVENTO === "PUB" || e.CD_TIPO_EVENTO === "PUE") &&
        dia &&
        vivas.has(k) &&
        dia > (publicadas.get(k) ?? "")
      )
        publicadas.set(k, dia);
    }
    const recentes = abertas.filter((l) =>
      this.recente(publicadas.get(chave(l)) ?? null, data(l.DT_ABERTURA)?.dia ?? null),
    );

    const editais = new Map<string, string[]>();
    const escolhidas = new Set(recentes.map(chave));
    if (escolhidas.size)
      for await (const d of this.linhas(
        zip,
        "documento_lic.csv",
        [...CHAVE, "CD_TIPO_DOCUMENTO", "ARQUIVO_URL_DOWNLOAD"],
        signal,
      )) {
        const k = chave(d);
        if (d.CD_TIPO_DOCUMENTO !== "EDI" || !escolhidas.has(k)) continue;
        if (!d.ARQUIVO_URL_DOWNLOAD.startsWith("https://portal.tce.rs.gov.br/")) continue;
        editais.set(k, [...(editais.get(k) ?? []), d.ARQUIVO_URL_DOWNLOAD].slice(-20));
      }

    const itens = new Map<string, Aviso["itens"]>();
    if (escolhidas.size)
      for await (const i of this.linhas(
        zip,
        "item.csv",
        [...CHAVE, "DS_ITEM", "VL_TOTAL_ESTIMADO"],
        signal,
      )) {
        const k = chave(i);
        if (!escolhidas.has(k) || !i.DS_ITEM) continue;
        const lista = itens.get(k) ?? [];
        if (lista.length < MAX_ITENS)
          lista.push({
            numero: lista.length + 1,
            descricao: i.DS_ITEM,
            orcamento: orcamento(Number(i.VL_TOTAL_ESTIMADO || "x")),
          });
        itens.set(k, lista);
      }

    const dadosDe = zip.modificadoEm ?? this.agora().toISOString();
    return recentes.map((l) =>
      this.aviso({
        chaveNativa: chave(l),
        orgao: l.NM_ORGAO,
        cnpj: orgaos.get(l.CD_ORGAO),
        processo: l.NR_PROCESSO || null,
        numero: l.NR_LICITACAO,
        ano: Number(l.ANO_LICITACAO),
        objeto: l.DS_OBJETO,
        modalidade: MODALIDADES[l.CD_TIPO_MODALIDADE] ?? "",
        dadosDe,
        abertura: data(l.DT_ABERTURA)?.instante ?? null,
        orcamento:
          l.BL_ORCAMENTO_SIGILOSO === "S"
            ? { situacao: "sigiloso", valor: null }
            : orcamento(Number(l.VL_LICITACAO || "x")),
        arquivos: (editais.get(chave(l)) ?? []).map((url, i) => ({
          numero: i + 1,
          nome: "Edital",
          url,
          data: dadosDe,
        })),
        itens: itens.get(chave(l)),
        link: l.LINK_LICITACON_CIDADAO || "https://dados.tce.rs.gov.br/",
      }),
    );
  }
}
