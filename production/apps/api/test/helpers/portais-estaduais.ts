import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { FonteBa } from "../../src/modules/radar/estaduais/ba.js";
import type { FonteEstadual } from "../../src/modules/radar/estaduais/base.js";
import { FonteEs } from "../../src/modules/radar/estaduais/es.js";
import type { Buscar } from "../../src/modules/radar/estaduais/leitura.js";
import { FontePb } from "../../src/modules/radar/estaduais/pb.js";
import { FontePe } from "../../src/modules/radar/estaduais/pe.js";
import { FonteRj } from "../../src/modules/radar/estaduais/rj.js";
import { FonteRs } from "../../src/modules/radar/estaduais/rs.js";
import type { Aviso, FonteId } from "../../src/modules/radar/fonte.js";
import { FontePncp } from "../../src/modules/radar/pncp.js";

/** Respostas REAIS das seis fontes (30/12/2026), só com as colunas lidas; o portal é substituído. */
type Linha = Record<string, string>;
export const real = <T>(nome: string) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/estaduais/${nome}.json`, import.meta.url), "utf8"),
  ) as T;

export function csvDe(linhas: Linha[], sep: string, latin1 = false) {
  const colunas = Object.keys(linhas[0]!);
  const celula = (v: string) => `"${v.replaceAll('"', '""')}"`;
  const texto = [colunas, ...linhas.map((l) => colunas.map((c) => l[c] ?? ""))]
    .map((l) => l.map(celula).join(sep))
    .join("\r\n");
  return Buffer.from(texto + "\r\n", latin1 ? "latin1" : "utf8");
}

export function zipDe(arquivos: Record<string, Buffer>) {
  const locais: Buffer[] = [];
  const indice: Buffer[] = [];
  let posicao = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const dados = deflateRawSync(conteudo);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(nome.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(dados.length, 20);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt32LE(posicao, 42);
    locais.push(local, Buffer.from(nome), dados);
    indice.push(central, Buffer.from(nome));
    posicao += 30 + nome.length + dados.length;
  }
  const central = Buffer.concat(indice);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(Object.keys(arquivos).length, 10);
  fim.writeUInt32LE(central.length, 12);
  fim.writeUInt32LE(posicao, 16);
  return Buffer.concat([...locais, central, fim]);
}

const json = (x: unknown) => Buffer.from(JSON.stringify(x));
const latin = (x: unknown) => Buffer.from(JSON.stringify(x), "latin1");

/** Cada endereço pedido devolve o arquivo correspondente, com HEAD e faixa de bytes. */
export function servir(rotas: (url: string) => Buffer | null, pedidos: string[] = []): Buscar {
  return async (url, init) => {
    pedidos.push(url);
    const corpo = rotas(url);
    if (!corpo) return new Response("", { status: 404 });
    const headers = { "last-modified": "Wed, 30 Dec 2026 06:00:00 GMT" };
    if (init.method === "HEAD")
      return new Response(null, {
        headers: { ...headers, "content-length": String(corpo.length) },
      });
    const faixa = /bytes=(\d+)-(\d+)/.exec(init.headers.Range ?? "");
    if (faixa)
      return new Response(new Uint8Array(corpo.subarray(Number(faixa[1]), Number(faixa[2]) + 1)), {
        status: 206,
        headers,
      });
    return new Response(new Uint8Array(corpo), { headers });
  };
}

export const AGORA = () => new Date("2026-12-30T18:00:00Z");

/**
 * Linhas de item no formato real de cada arquivo (cabeçalhos lidos em 30/12/2026), com conteúdo
 * sintético ligado ao certame da fixture.
 */
function itensDe(uf: "rs" | "ba" | "pb", primeira: Linha): Linha[] {
  if (uf === "rs") {
    const { CD_ORGAO, NR_LICITACAO, ANO_LICITACAO, CD_TIPO_MODALIDADE } = primeira;
    const chave = { CD_ORGAO, NR_LICITACAO, ANO_LICITACAO, CD_TIPO_MODALIDADE } as Linha;
    return [
      { ...chave, DS_ITEM: "Microscópio de bancada", VL_TOTAL_ESTIMADO: "1347.84" },
      { ...chave, NR_LICITACAO: "0", DS_ITEM: "Item de outra licitação", VL_TOTAL_ESTIMADO: "1" },
    ];
  }
  if (uf === "ba")
    return [
      {
        "Processo de Aquisição": primeira["Processo de Aquisição"]!,
        "Nome do Item Completo": 'Tubo de 1/2" polegada, "rígido", para uso em laboratorio',
        VAL_ITEM_TOTAL_ESTIMADO: "384,800000",
      },
    ];
  return [];
}

/** Os arquivos da fixture são os de 2026; `anos` diz quais anos o portal já publicou. */
export function rotas(
  uf: Exclude<FonteId, "pncp">,
  anos: number[] = [2026],
  linhasPorAno?: (ano: number) => Linha[],
): (url: string) => Buffer | null {
  const d = real<Record<string, never>>(uf) as Record<string, unknown>;
  const linhas = (k: string) => d[k] as Linha[];
  if (uf === "pe")
    return (url) => {
      const resposta = (conteudo: unknown) => latin({ resposta: { conteudo } });
      if (url.includes("Unidades")) return resposta(d.unidades);
      if (url.includes("LicitacaoUG")) {
        const ano = Number(/ANOMODALIDADE=(\d{4})/.exec(url)![1]);
        if (!anos.includes(ano)) return resposta([]);
        return resposta(linhasPorAno?.(ano) ?? d.licitacoes);
      }
      // Sem remessa do orçamento, a fonte responde lista vazia.
      if (url.includes("Remessa_")) return resposta([]);
      const id = /ProcessoLicitatorio=(\d+)/.exec(url)![1]!;
      return resposta((d.documentos as Record<string, unknown>)[id] ?? []);
    };
  if (uf === "pb")
    return (url) => {
      const ano = Number(/[?&]ano=(\d{4})/.exec(url)![1]);
      const itens = url.includes("itens_contratacoes");
      const primeiro = linhas("contratacoes")[0]!;
      const dados = !anos.includes(ano)
        ? []
        : itens
          ? [1, 2].map(() => ({
              nuProcesso: primeiro.numeroProcesso,
              descricao: "Item da ata, repetido por fornecedor",
              quantidade: 2,
              valorTotalEstimado: 10,
            }))
          : (linhasPorAno?.(ano) ?? linhas("contratacoes"));
      return json({ dados, paginacao: { total_paginas: dados.length ? 1 : 0 } });
    };
  if (uf === "es")
    return (url) => {
      if (url.endsWith("portal-da-transparencia-compras-publicas"))
        return Buffer.from(
          anos
            .flatMap((ano) =>
              ["Licitacoes", "Editais", "Lotes", "ItensLotes"].map((n) => {
                const id = `${ano}${n.length}`.padStart(8, "0");
                const arquivo = `${n.toLowerCase()}-${ano}.csv`;
                return `<a href="https://dados.es.gov.br/dataset/ea970c7f/resource/${id}/download/${arquivo}">Baixar</a>`;
              }),
            )
            .join("\n"),
        );
      const m = /\/(licitacoes|editais|lotes|itenslotes)-(\d{4})\.csv$/.exec(url);
      if (!m || !anos.includes(Number(m[2]))) return null;
      const nome = m[1] === "itenslotes" ? "itens" : m[1]!;
      return csvDe(
        nome === "licitacoes" ? (linhasPorAno?.(Number(m[2])) ?? linhas(nome)) : linhas(nome),
        ";",
      );
    };
  if (uf === "rs") {
    const orgaos = csvDe(linhas("orgaos"), ",");
    const zips = new Map(
      anos.map((ano) => {
        const licitacoes = linhasPorAno?.(ano) ?? linhas("licitacao");
        return [
          `/ano/${ano}.csv.zip`,
          zipDe({
            "licitacao.csv": csvDe(licitacoes, ","),
            "evento_lic.csv": csvDe(linhas("eventos"), ","),
            "documento_lic.csv": csvDe(linhas("documentos"), ","),
            "item.csv": csvDe(itensDe("rs", licitacoes[0]!), ","),
          }),
        ] as const;
      }),
    );
    return (url) => {
      if (!url.endsWith(".zip")) return orgaos;
      return [...zips].find(([fim]) => url.endsWith(fim))?.[1] ?? null;
    };
  }
  const zip =
    uf === "ba"
      ? zipDe({
          "VW_PROC_AQUISICAO_LIC_REQ.csv": csvDe(linhas("licitacoes"), ";"),
          "VW_PROC_AQUISICAO_ITEM.csv": csvDe(itensDe("ba", linhas("licitacoes")[0]!), ";"),
        })
      : zipDe({
          "LICITACOES.CSV": csvDe(linhas("licitacoes"), ";", true),
          "ITENS_LICITACOES.CSV": csvDe(linhas("itens"), ";", true),
        });
  return () => zip;
}

const CLASSES = { pe: FontePe, pb: FontePb, rs: FonteRs, ba: FonteBa, rj: FonteRj, es: FonteEs };

export function fonte(
  uf: Exclude<FonteId, "pncp">,
  buscar: Buscar = servir(rotas(uf)),
  agora: () => Date = AGORA,
): FonteEstadual {
  return new CLASSES[uf]({ buscar, pausaMs: 0, agora });
}

export async function lerTudo(f: FonteEstadual): Promise<Aviso[]> {
  const r = await f.ler(
    { uf: f.id.toUpperCase(), modalidade: 0, inicio: "", fim: "", pagina: 1 },
    AbortSignal.timeout(10000),
  );
  const avisos: Aviso[] = [];
  for (const l of r.lidas)
    avisos.push((await f.completar(l.bruto, null, AbortSignal.timeout(10000))).aviso);
  return avisos;
}

/** Publicações reais do PNCP dos mesmos certames, já normalizadas pelo leitor do PNCP. */
export function doPncp(uf: string): Aviso[] {
  const p = new FontePncp({ pausaMs: 0 });
  return real<Record<string, unknown[]>>("pncp")[uf]!.map((b) => p.normalizar(b));
}
