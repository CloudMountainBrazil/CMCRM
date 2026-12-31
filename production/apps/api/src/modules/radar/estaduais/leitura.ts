import { request } from "node:https";
import { Readable } from "node:stream";
import { createInflateRaw } from "node:zlib";
import { rootCertificates } from "node:tls";
import { FonteErro } from "../fonte.js";

/** HTTP, ZIP por faixa e CSV em fluxo para as fontes estaduais. Só leitura pública, sem identificação. */
export type Buscar = (
  url: string,
  init: { method: "GET" | "HEAD"; headers: Record<string, string>; signal: AbortSignal },
) => Promise<Response>;

/** `https` do Node, para poder acrescentar um intermediário só a um cliente. Nunca desliga a verificação. */
export function buscarHttps(intermediarios: string[] = []): Buscar {
  const ca = intermediarios.length ? [...rootCertificates, ...intermediarios] : undefined;
  return (url, init) =>
    new Promise((resolve, reject) => {
      const req = request(
        url,
        { method: init.method, headers: init.headers, signal: init.signal, ca },
        (res) => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers))
            if (typeof v === "string") headers.set(k, v);
          const status = res.statusCode ?? 502;
          const semCorpo = init.method === "HEAD" || status === 204 || status === 304;
          if (semCorpo) res.resume();
          resolve(
            new Response(semCorpo ? null : (Readable.toWeb(res) as ReadableStream), {
              status,
              headers,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
}

export interface Portal {
  /** Prefixo dos códigos de erro (ex.: "PE"). */
  sigla: string;
  origens: string[];
  buscar: Buscar;
  /** Pausa mínima entre pedidos (Crawl-Delay). */
  pausaMs: number;
}

export class Cliente {
  private livre = 0;
  constructor(private readonly p: Portal) {}

  async pedir(
    endereco: string,
    signal: AbortSignal,
    opcoes: { method?: "GET" | "HEAD"; faixa?: [number, number] } = {},
  ): Promise<Response> {
    let url = new URL(endereco);
    for (let salto = 0; salto < 3; salto++) {
      if (!this.p.origens.includes(url.origin)) throw new FonteErro(`${this.p.sigla}_ORIGEM`);
      const esperar = this.livre - Date.now();
      this.livre = Math.max(this.livre, Date.now()) + this.p.pausaMs;
      if (esperar > 0) await new Promise((r) => setTimeout(r, esperar));
      const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0 (compatible)" };
      if (opcoes.faixa) headers.Range = `bytes=${opcoes.faixa[0]}-${opcoes.faixa[1]}`;
      let r: Response;
      try {
        r = await this.p.buscar(url.href, { method: opcoes.method ?? "GET", headers, signal });
      } catch {
        throw new FonteErro(`${this.p.sigla}_FORA_DO_AR`);
      }
      const destino = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && destino) {
        await r.body?.cancel();
        url = new URL(destino, url);
        continue;
      }
      if (r.status !== (opcoes.faixa ? 206 : 200)) {
        await r.body?.cancel();
        const pedida = Number(r.headers.get("retry-after"));
        throw new FonteErro(
          `${this.p.sigla}_HTTP_${r.status}`,
          Number.isFinite(pedida) && pedida > 0 ? Math.min(pedida, 86400) : null,
        );
      }
      return r;
    }
    throw new FonteErro(`${this.p.sigla}_REDIRECT`);
  }

  async bytes(
    url: string,
    signal: AbortSignal,
    faixa?: [number, number],
    ler?: (r: Response) => void,
  ): Promise<Buffer> {
    const r = await this.pedir(url, signal, { faixa });
    ler?.(r);
    const partes: Uint8Array[] = [];
    let total = 0;
    for await (const parte of corpo(r, this.p.sigla)) {
      total += parte.byteLength;
      if (total > 209_715_200) throw new FonteErro(`${this.p.sigla}_TAMANHO`);
      partes.push(parte);
    }
    return Buffer.concat(partes);
  }

  async json(url: string, signal: AbortSignal, codificacao = "utf-8"): Promise<unknown> {
    const b = await this.bytes(url, signal);
    try {
      return JSON.parse(new TextDecoder(codificacao).decode(b)) as unknown;
    } catch {
      throw new FonteErro(`${this.p.sigla}_SCHEMA`);
    }
  }
}

async function* corpo(r: Response, sigla: string): AsyncGenerator<Uint8Array> {
  if (!r.body) throw new FonteErro(`${sigla}_SCHEMA`);
  try {
    for await (const parte of r.body as unknown as AsyncIterable<Uint8Array>) yield parte;
  } catch {
    throw new FonteErro(`${sigla}_FORA_DO_AR`);
  }
}

export interface Arquivado {
  nome: string;
  posicao: number;
  comprimido: number;
  metodo: number;
}

export interface Zip {
  modificadoEm: string | null;
  entradas: Arquivado[];
  abrir(nome: string, signal: AbortSignal): AsyncGenerator<Uint8Array>;
}

const MAX_DESCOMPACTADO = 2 * 1024 ** 3;

/** Lê só o índice e os arquivos pedidos de um ZIP remoto, por faixa de bytes. */
export async function abrirZip(c: Cliente, url: string, sigla: string, signal: AbortSignal) {
  const erro = () => new FonteErro(`${sigla}_ZIP`);
  const cabeca = await c.pedir(url, signal, { method: "HEAD" });
  const tamanho = Number(cabeca.headers.get("content-length"));
  if (!Number.isSafeInteger(tamanho) || tamanho < 22) throw erro();
  const inicio = Math.max(0, tamanho - 65536);
  const fim = await c.bytes(url, signal, [inicio, tamanho - 1]);
  const i = fim.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (i < 0) throw erro();
  let p = fim.readUInt32LE(i + 16) - inicio;
  const entradas: Arquivado[] = [];
  for (let n = fim.readUInt16LE(i + 10); n > 0; n--) {
    if (p < 0 || p + 46 > fim.length || fim.readUInt32LE(p) !== 0x02014b50) throw erro();
    const nome = fim.readUInt16LE(p + 28);
    entradas.push({
      nome: fim.toString("latin1", p + 46, p + 46 + nome),
      metodo: fim.readUInt16LE(p + 10),
      comprimido: fim.readUInt32LE(p + 20),
      posicao: fim.readUInt32LE(p + 42),
    });
    p += 46 + nome + fim.readUInt16LE(p + 30) + fim.readUInt16LE(p + 32);
  }
  const data = Date.parse(cabeca.headers.get("last-modified") ?? "");
  const zip: Zip = {
    modificadoEm: Number.isFinite(data) ? new Date(data).toISOString() : null,
    entradas,
    async *abrir(nome, sinal) {
      const e = entradas.find((x) => x.nome.toLowerCase() === nome.toLowerCase());
      if (!e || e.metodo !== 8) throw erro();
      const local = await c.bytes(url, sinal, [e.posicao, e.posicao + 29]);
      const dados = e.posicao + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const r = await c.pedir(url, sinal, { faixa: [dados, dados + e.comprimido - 1] });
      const inflar = createInflateRaw();
      const origem = Readable.from(corpo(r, sigla));
      origem.on("error", (err) => inflar.destroy(err));
      origem.pipe(inflar);
      try {
        let total = 0;
        for await (const parte of inflar) {
          total += (parte as Buffer).length;
          // Teto do descompactado: um ZIP que se expande sem fim não passa.
          if (total > MAX_DESCOMPACTADO) throw new FonteErro(`${sigla}_TAMANHO`);
          yield parte as Buffer;
        }
      } catch (err) {
        throw err instanceof FonteErro ? err : erro();
      } finally {
        origem.destroy();
      }
    },
  };
  return zip;
}

/**
 * CSV em fluxo (aspas, separador dentro do campo, quebra de linha dentro do campo). Entrega objetos
 * só com as colunas pedidas: o resto, inclusive dado pessoal, nunca sai daqui. Coluna ausente = erro.
 */
export async function* csv<K extends string>(
  partes: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  opcoes: { sigla: string; separador: string; colunas: readonly K[]; codificacao?: string },
): AsyncGenerator<Record<K, string>> {
  const texto = new TextDecoder(opcoes.codificacao ?? "utf-8");
  const sep = opcoes.separador;
  let linha: string[] = [];
  let campo = "";
  let aspas = false;
  let fechou = false;
  let indices: number[] | null = null;
  const prontas: Record<K, string>[] = [];

  const fecharLinha = () => {
    linha.push(campo);
    campo = "";
    fechou = false;
    const atual = linha;
    linha = [];
    if (atual.length === 1 && atual[0] === "") return;
    if (!indices) {
      const nomes = atual.map((x) => x.replace(/^\uFEFF/, "").trim());
      indices = opcoes.colunas.map((c) => nomes.indexOf(c));
      if (indices.some((i) => i < 0)) throw new FonteErro(`${opcoes.sigla}_COLUNAS`);
      return;
    }
    const obj = {} as Record<K, string>;
    opcoes.colunas.forEach((c, i) => (obj[c] = (atual[indices![i]!] ?? "").trim()));
    prontas.push(obj);
  };

  const consumir = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]!;
      if (aspas) {
        if (ch === '"') {
          aspas = false;
          fechou = true;
        } else campo += ch;
      } else if (fechou && ch !== '"' && ch !== sep && ch !== "\r" && ch !== "\n") {
        // Aspas soltas no meio do texto (arquivo de itens da Bahia): o campo não tinha acabado.
        campo += '"' + ch;
        aspas = true;
        fechou = false;
      } else if (ch === '"' && (fechou || campo === "")) {
        if (fechou) campo += '"';
        aspas = true;
        fechou = false;
      } else if (ch === sep) {
        linha.push(campo);
        campo = "";
        fechou = false;
      } else if (ch === "\n") fecharLinha();
      else if (ch !== "\r") campo += ch;
      if (campo.length > 200_000) throw new FonteErro(`${opcoes.sigla}_CSV`);
    }
  };

  for await (const parte of partes) {
    consumir(texto.decode(parte, { stream: true }));
    while (prontas.length) yield prontas.shift()!;
  }
  consumir(texto.decode());
  if (campo || linha.length) fecharLinha();
  if (!indices) throw new FonteErro(`${opcoes.sigla}_COLUNAS`);
  yield* prontas;
}
