import type { Aviso } from "../fonte.js";
import { SECTIGO_OV_R36 } from "./ba-intermediario.js";
import {
  data,
  decimalBr,
  encerrado,
  FonteEstadual,
  orcamento,
  type OpcoesEstadual,
} from "./base.js";
import { abrirZip, buscarHttps, Cliente, csv } from "./leitura.js";

/** Bahia: licitações do SIMPAS em dados.ba.gov.br. Sem dispensa, sem link e sem edital. */
const PAGINA = "https://dados.ba.gov.br/dataset/36c792f9-1999-4f21-a669-752a178b06b7";
const ARQUIVO = `${PAGINA}/resource/c5040c7d-4375-459e-93b0-beca841f63b4/download/licitacoes.zip`;

export class FonteBa extends FonteEstadual {
  readonly id = "ba" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "BA",
      origens: ["https://dados.ba.gov.br"],
      // O servidor manda o intermediário errado: o certo entra só neste cliente, com verificação.
      buscar: opcoes.buscar ?? buscarHttps([SECTIGO_OV_R36]),
      pausaMs: opcoes.pausaMs ?? 1000,
    });
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const zip = await abrirZip(this.http, ARQUIVO, "BA", signal);
    const dadosDe = zip.modificadoEm ?? this.agora().toISOString();
    const avisos: Aviso[] = [];
    for await (const l of csv(zip.abrir("VW_PROC_AQUISICAO_LIC_REQ.csv", signal), {
      sigla: "BA",
      separador: ";",
      colunas: [
        "Processo de Aquisição",
        "Modalidade",
        "Situação",
        "Órgão Solicitante",
        "Unidade",
        "Valor Estimado",
        "Processo SEI",
        "Data de Publicação DOE",
        "Data de Abertura",
        "Objeto",
        "Ano da Aquisição",
      ],
    })) {
      if (encerrado(l["Situação"])) continue;
      const publicacao = data(l["Data de Publicação DOE"]);
      const abertura = data(l["Data de Abertura"]);
      if (!this.recente(publicacao?.dia ?? null, abertura?.dia ?? null)) continue;
      avisos.push(
        this.aviso({
          chaveNativa: l["Processo de Aquisição"],
          // Há linha real sem o nome do órgão; a unidade vem preenchida.
          orgao: l["Órgão Solicitante"] || l["Unidade"],
          processo: l["Processo SEI"] || null,
          processoSei: l["Processo SEI"],
          numero: l["Processo de Aquisição"],
          ano: Number(l["Ano da Aquisição"]),
          objeto: l["Objeto"],
          modalidade: l["Modalidade"],
          situacao: l["Situação"],
          dadosDe,
          abertura: abertura?.instante ?? null,
          orcamento: orcamento(decimalBr(l["Valor Estimado"])),
          link: PAGINA,
        }),
      );
    }
    return avisos;
  }
}
