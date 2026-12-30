import type { Aviso } from "../fonte.js";
import {
  data,
  decimalBr,
  encerrado,
  FonteEstadual,
  orcamento,
  type OpcoesEstadual,
} from "./base.js";
import { abrirZip, buscarHttps, Cliente, csv } from "./leitura.js";

/**
 * Rio de Janeiro: extração do SIGA. O edital no SIGA exige captcha: nunca é pedido; vem da
 * publicação do mesmo certame no PNCP.
 */
const ORIGEM = "https://www.compras.rj.gov.br";
const ARQUIVO = `${ORIGEM}/siga/imagens/EDITAIS_E_LICITACOES.zip`;
const MAX_ITENS = 500;

export class FonteRj extends FonteEstadual {
  readonly id = "rj" as const;
  private readonly http: Cliente;

  constructor(opcoes: OpcoesEstadual = {}) {
    super(opcoes);
    this.http = new Cliente({
      sigla: "RJ",
      origens: [ORIGEM],
      buscar: opcoes.buscar ?? buscarHttps(),
      pausaMs: opcoes.pausaMs ?? 1000,
    });
  }

  protected async carregar(signal: AbortSignal): Promise<Aviso[]> {
    const zip = await abrirZip(this.http, ARQUIVO, "RJ", signal);
    const opcoes = { sigla: "RJ", separador: ";", codificacao: "latin1" };
    const linhas = [];
    for await (const l of csv(zip.abrir("LICITACOES.CSV", signal), {
      ...opcoes,
      colunas: [
        "ID Licitação",
        "Licitação",
        "Unidade",
        "Objeto",
        "Modalidade",
        "Data/hora da Publicação",
        "Data/Hora Limite de Proposta",
        "Data/Hora Abertura de Sessão",
        "Status",
        "Valor Total Estimado (R$)",
        "Processos",
        "Data_extracao",
      ],
    })) {
      if (encerrado(l["Status"])) continue;
      const publicacao = data(l["Data/hora da Publicação"]);
      const abertura = data(l["Data/Hora Abertura de Sessão"]);
      if (this.recente(publicacao?.dia ?? null, abertura?.dia ?? null)) linhas.push(l);
    }

    const itens = new Map<string, Aviso["itens"]>(linhas.map((l) => [l["ID Licitação"], []]));
    for await (const i of csv(zip.abrir("ITENS_LICITACOES.CSV", signal), {
      ...opcoes,
      colunas: ["ID Licitação", "Descrição"],
    })) {
      const lista = itens.get(i["ID Licitação"]);
      if (lista && lista.length < MAX_ITENS && i["Descrição"])
        lista.push({
          numero: lista.length + 1,
          descricao: i["Descrição"],
          orcamento: orcamento(null),
        });
    }

    return linhas.map((l) => {
      const publicacao = data(l["Data/hora da Publicação"]);
      const abertura = data(l["Data/Hora Abertura de Sessão"]);
      const id = l["ID Licitação"].replace(/\D/g, "");
      return this.aviso({
        chaveNativa: id,
        idSiga: id,
        orgao: l["Unidade"],
        processo: l["Processos"].split(/[,;|]/)[0]!.trim() || null,
        numero: l["Licitação"],
        ano: Number(publicacao?.dia.slice(0, 4) ?? abertura?.dia.slice(0, 4)),
        objeto: l["Objeto"],
        modalidade: l["Modalidade"],
        situacao: l["Status"],
        dadosDe:
          data(l["Data_extracao"])?.instante ?? zip.modificadoEm ?? this.agora().toISOString(),
        encerramento: data(l["Data/Hora Limite de Proposta"])?.instante ?? null,
        abertura: abertura?.instante ?? null,
        orcamento: orcamento(decimalBr(l["Valor Total Estimado (R$)"])),
        itens: itens.get(l["ID Licitação"]),
        link: `${ORIGEM}/EditaisLicitacoes/detalhar.action?idLic=${id}`,
      });
    });
  }
}
