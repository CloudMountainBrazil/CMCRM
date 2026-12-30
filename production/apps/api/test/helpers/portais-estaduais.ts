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

export function rotas(uf: Exclude<FonteId, "pncp">): (url: string) => Buffer | null {
  const d = real<Record<string, never>>(uf) as Record<string, unknown>;
  const linhas = (k: string) => d[k] as Linha[];
  if (uf === "pe")
    return (url) => {
      const resposta = (conteudo: unknown) => latin({ resposta: { conteudo } });
      if (url.includes("Unidades")) return resposta(d.unidades);
      if (url.includes("LicitacaoUG")) return resposta(d.licitacoes);
      const id = /ProcessoLicitatorio=(\d+)/.exec(url)![1]!;
      return resposta((d.documentos as Record<string, unknown>)[id] ?? []);
    };
  if (uf === "pb")
    return () =>
      json({
        dados: d.contratacoes,
        paginacao: { total_paginas: 1 },
      });
  if (uf === "es")
    return (url) => {
      const nome = /\/(licitacoes|editais|lotes|itenslotes)-2026\.csv$/.exec(url)?.[1];
      return nome ? csvDe(linhas(nome === "itenslotes" ? "itens" : nome), ";") : null;
    };
  if (uf === "rs") {
    const zip = zipDe({
      "licitacao.csv": csvDe(linhas("licitacao"), ","),
      "evento_lic.csv": csvDe(linhas("eventos"), ","),
      "documento_lic.csv": csvDe(linhas("documentos"), ","),
    });
    const orgaos = csvDe(linhas("orgaos"), ",");
    return (url) => (url.endsWith(".zip") ? zip : orgaos);
  }
  const zip =
    uf === "ba"
      ? zipDe({ "VW_PROC_AQUISICAO_LIC_REQ.csv": csvDe(linhas("licitacoes"), ";") })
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
): FonteEstadual {
  return new CLASSES[uf]({ buscar, pausaMs: 0, agora: AGORA });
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
