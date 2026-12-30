import { FonteErro, type Aviso } from "../fonte.js";
import { data, encerrado, FonteEstadual, orcamento, type OpcoesEstadual } from "./base.js";
import { buscarHttps, Cliente } from "./leitura.js";

/** Pernambuco: API de dados abertos do TCE-PE (cadastro no Tribunal, não o PE-Integrado). */
const API = "https://sistemas.tcepe.tc.br/DadosAbertos/";
const DOWNLOAD =
  "https://portal.tce.pe.gov.br/remessatcepe/services/licon/api/publico/webservice/documentos-download/externo";

type Linha = Record<string, unknown>;
const texto = (x: unknown) => (typeof x === "string" ? x.trim() : "");

export class FontePe extends FonteEstadual {
  readonly id = "pe" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "PE",
      origens: ["https://sistemas.tcepe.tc.br"],
      buscar: opcoes.buscar ?? buscarHttps(),
      pausaMs: opcoes.pausaMs ?? 1000,
    });
  }

  private async consultar(caminho: string, signal: AbortSignal): Promise<Linha[]> {
    const r = (await this.http.json(API + caminho, signal, "latin1")) as {
      resposta?: { conteudo?: unknown; tamanhoResultado?: number; limiteResultado?: number };
    } | null;
    const x = r?.resposta;
    if (!x || (x.conteudo != null && !Array.isArray(x.conteudo))) throw new FonteErro("PE_SCHEMA");
    // Teto sem aviso de erro: carga pela metade não entra.
    if (x.limiteResultado && x.tamanhoResultado === x.limiteResultado)
      throw new FonteErro("PE_TRUNCADO");
    return (x.conteudo ?? []) as Linha[];
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const unidades = new Map(
      (await this.consultar("UnidadesJurisdicionadas!json", signal))
        .filter((u) => texto(u.ESFERA).toLowerCase() === "estadual")
        .map((u) => [texto(u.ID_UNIDADE_GESTORA), texto(u.CNPJ).replace(/\D/g, "")]),
    );
    if (!unidades.size) throw new FonteErro("PE_SCHEMA");
    return this.porAno((ano) => this.doAno(ano, unidades, signal));
  }

  private async doAno(
    ano: number,
    unidades: Map<string, string>,
    signal: AbortSignal,
  ): Promise<Aviso[] | null> {
    const linhas = await this.consultar(`LicitacaoUG!json?ANOMODALIDADE=${ano}`, signal);
    if (!linhas.length) return null;
    if (!("CODIGOPL" in linhas[0]! && "NUMEROPROCESSO" in linhas[0]!))
      throw new FonteErro("PE_COLUNAS");
    const dadosDe = linhas.reduce((m, l) => {
      const d = data(texto(l.DATAEMISSAOEDITAL))?.instante;
      return d && d > m && d <= this.agora().toISOString() ? d : m;
    }, "1970-01-01T00:00:00.000Z");
    return linhas.flatMap((l) => {
      const cnpj = unidades.get(texto(l.CODIGOUG));
      if (cnpj === undefined || encerrado(texto(l.SITUACAOLICITACAO))) return [];
      const emissao = data(texto(l.DATAEMISSAOEDITAL));
      const abertura = data(texto(l.DATASESSAOABERTURA));
      if (!this.recente(emissao?.dia ?? null, abertura?.dia ?? null)) return [];
      const processo = texto(l.NUMEROPROCESSO);
      return [
        this.aviso({
          chaveNativa: texto(l.CODIGOPL),
          orgao: texto(l.UG),
          cnpj,
          processo:
            processo && texto(l.ANOPROCESSO) ? `${processo}/${texto(l.ANOPROCESSO)}` : processo,
          numero: `${texto(l.NUMEROMODALIDADE)}/${texto(l.ANOMODALIDADE)}`,
          ano: Number(texto(l.ANOMODALIDADE)),
          objeto: texto(l.OBJETOCONFORMEEDITAL),
          modalidade: texto(l.NOMEMODALIDADE),
          situacao: texto(l.SITUACAOLICITACAO),
          dadosDe,
          abertura: abertura?.instante ?? null,
          orcamento: orcamento(Number(texto(l.VALORORCAMENTOESTIMATIVO) || "x")),
          link: `${API}LicitacoesDocumentos!json?ProcessoLicitatorio=${texto(l.CODIGOPL)}`,
        }),
      ];
    });
  }

  /** Só o documento que a fonte chama de edital: outro tipo (termo de referência) não serve. */
  protected override async detalhar(aviso: Aviso, signal: AbortSignal): Promise<Aviso> {
    const codigo = aviso.referencia.slice(3).replace(/\D/g, "");
    const docs = await this.consultar(
      `LicitacoesDocumentos!json?ProcessoLicitatorio=${codigo}`,
      signal,
    );
    for (const d of docs) {
      if (texto(d.TipoArquivo) !== "Arquivo PDF do Edital") continue;
      const m = /tipoFonteDocumento=(\w+)&idDocumento=(\d+)/.exec(texto(d.LinkArquivo));
      if (!m) continue;
      aviso.arquivos.push({
        numero: Number(m[2]),
        nome: "Edital",
        url: `${DOWNLOAD}?tipoFonteDocumento=${m[1]}&idDocumento=${m[2]}`,
        data: data(texto(d.Data))?.instante ?? aviso.atualizadoEm,
      });
    }
    aviso.itens = await this.itensDoOrcamento(codigo, aviso.processo, signal);
    return aviso;
  }

  /**
   * O orçamento da remessa usa o `CODIGOPL` como `processoContratacaoId`. O cabeçalho confere
   * que é o mesmo processo antes de qualquer item entrar; sem a prova, fica "não informado".
   */
  private async itensDoOrcamento(
    codigo: string,
    processo: string | null,
    signal: AbortSignal,
  ): Promise<Aviso["itens"]> {
    try {
      const filtro = `!json?processoContratacaoId=${codigo}`;
      const [c] = await this.consultar(`Remessa_ProcessoContratacao${filtro}`, signal);
      const conferido = `${texto(c?.numeroContratacao)}/${texto(c?.anoContratacao)}`;
      if (!c || !processo || conferido.replace(/^0+/, "") !== processo.replace(/^0+/, ""))
        return [];
      const sigiloso = texto(c.orcamentoSigiloso) === "1";
      const itens = await this.consultar(`Remessa_ProcessoContratacaoOrcamento${filtro}`, signal);
      return itens
        .filter((i) => texto(i.itemDescricao))
        .slice(0, 500)
        .map((i, n) => ({
          numero: n + 1,
          descricao: texto(i.itemDescricao),
          orcamento: sigiloso
            ? { situacao: "sigiloso" as const, valor: null }
            : orcamento(Number(texto(i.ValorTotal) || "x")),
        }));
    } catch (err) {
      // A remessa de um certame pode não existir; queda da fonte sobe e o motor tenta de novo.
      if (err instanceof FonteErro && err.codigo === "PE_HTTP_404") return [];
      throw err;
    }
  }
}
