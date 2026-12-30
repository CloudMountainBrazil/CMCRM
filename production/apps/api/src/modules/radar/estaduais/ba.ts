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
const MAX_ITENS = 500;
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
    const vivas = [];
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
      if (this.recente(publicacao?.dia ?? null, abertura?.dia ?? null)) vivas.push(l);
    }

    const itens = new Map<string, Aviso["itens"]>(
      vivas.map((l) => [l["Processo de Aquisição"], []]),
    );
    if (itens.size)
      for await (const i of csv(zip.abrir("VW_PROC_AQUISICAO_ITEM.csv", signal), {
        sigla: "BA",
        separador: ";",
        colunas: ["Processo de Aquisição", "Nome do Item Completo", "VAL_ITEM_TOTAL_ESTIMADO"],
      })) {
        const lista = itens.get(i["Processo de Aquisição"]);
        if (lista && lista.length < MAX_ITENS && i["Nome do Item Completo"])
          lista.push({
            numero: lista.length + 1,
            descricao: i["Nome do Item Completo"],
            orcamento: orcamento(decimalBr(i["VAL_ITEM_TOTAL_ESTIMADO"])),
          });
      }

    return vivas.map((l) => {
      const abertura = data(l["Data de Abertura"]);
      return this.aviso({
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
        itens: itens.get(l["Processo de Aquisição"]),
        link: PAGINA,
      });
    });
  }
}
