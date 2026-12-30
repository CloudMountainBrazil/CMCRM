import { chavesPncp } from "./chaves.js";
import {
  FonteErro,
  type Aviso,
  type Fonte,
  type Item,
  type Orcamento,
  type Pedido,
  type Situacao,
} from "./fonte.js";

/** PNCP pela API pública documentada: consulta (lista e detalhe) e integração (itens e arquivos). */
const ORIGEM = "https://pncp.gov.br";
const TAMANHO_PAGINA = 50;
const ITENS_POR_PAGINA = 500;
/** Páginas de itens por passagem do motor: o resto fica guardado e retoma na próxima. */
const BLOCOS_POR_VEZ = 2;
const SITUACOES: Record<number, Situacao> = {
  1: "divulgada",
  2: "revogada",
  3: "anulada",
  4: "suspensa",
};

type Data = Record<string, unknown>;
function row(x: unknown): Data {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new FonteErro("PNCP_SCHEMA");
  return x as Data;
}
function str(x: unknown, max = 100000): string {
  if (typeof x !== "string" || x.length > max || !x.trim() || x.includes("\0"))
    throw new FonteErro("PNCP_TEXT");
  return x.trim();
}
const optional = (x: unknown): string | null =>
  typeof x === "string" && x.trim() && x.length <= 300 && !x.includes("\0") ? x.trim() : null;
function int(x: unknown): number {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < 0)
    throw new FonteErro("PNCP_INTEGER");
  return x;
}
/** O PNCP manda data sem fuso: lida como hora de Brasília. */
function time(x: unknown): string {
  const value = str(x, 48);
  if (!/^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[-+]\d\d:\d\d)?$/.test(value))
    throw new FonteErro("PNCP_DATE");
  return new Date(/(?:Z|[-+]\d\d:\d\d)$/.test(value) ? value : value + "-03:00").toISOString();
}
function budget(value: unknown, secret: boolean): Orcamento {
  if (secret) return { situacao: "sigiloso", valor: null };
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return { situacao: "desconhecido", valor: null };
  return value === 0 ? { situacao: "zero", valor: 0 } : { situacao: "informado", valor: value };
}

export interface OpcoesPncp {
  buscar?: typeof fetch;
  /** Pausa mínima entre pedidos ao portal. */
  pausaMs?: number;
}

export class FontePncp implements Fonte {
  readonly id = "pncp" as const;
  private readonly buscar: typeof fetch;
  private readonly pausaMs: number;
  private livre = 0;

  constructor(opcoes: OpcoesPncp = {}) {
    this.buscar = opcoes.buscar ?? ((url, init) => fetch(url, init));
    this.pausaMs = opcoes.pausaMs ?? 1000;
  }

  private async get(path: string, sinal: AbortSignal): Promise<unknown> {
    const url = new URL(path, ORIGEM);
    if (url.origin !== ORIGEM) throw new FonteErro("PNCP_ORIGIN");
    const esperar = this.livre - Date.now();
    this.livre = Math.max(this.livre, Date.now()) + this.pausaMs;
    if (esperar > 0) await new Promise((r) => setTimeout(r, esperar));
    try {
      const r = await this.buscar(url, {
        signal: AbortSignal.any([sinal, AbortSignal.timeout(30000)]),
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      if (r.status === 204) return null;
      if (!r.ok || !r.body || !r.headers.get("content-type")?.includes("json")) {
        await r.body?.cancel();
        const pedida = Number(r.headers.get("retry-after"));
        throw new FonteErro(
          r.ok ? "PNCP_SCHEMA" : `PNCP_HTTP_${r.status}`,
          Number.isFinite(pedida) && pedida > 0 ? Math.min(pedida, 86400) : null,
        );
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.byteLength;
        if (size > 8_388_608) throw new FonteErro("PNCP_SIZE");
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
    } catch (err) {
      if (err instanceof FonteErro) throw err;
      throw new FonteErro(err instanceof SyntaxError ? "PNCP_SCHEMA" : "PNCP_FORA_DO_AR");
    }
  }

  async ler(p: Pedido, sinal: AbortSignal) {
    const query = new URLSearchParams({
      dataInicial: p.inicio.replaceAll("-", ""),
      dataFinal: p.fim.replaceAll("-", ""),
      codigoModalidadeContratacao: String(p.modalidade),
      uf: p.uf,
      pagina: String(p.pagina),
      tamanhoPagina: String(TAMANHO_PAGINA),
    });
    const data = await this.get(
      "/api/consulta/v1/contratacoes/atualizacao?" + query.toString(),
      sinal,
    );
    // 204: nada na janela, ou a lista encolheu enquanto era percorrida.
    if (data === null) return { lidas: [], mais: false };
    const info = row(data);
    if (!Array.isArray(info.data) || int(info.numeroPagina) !== p.pagina)
      throw new FonteErro("PNCP_PAGE");
    return {
      lidas: info.data.map((bruto: unknown) => ({
        referencia: str(row(bruto).numeroControlePNCP, 40),
        bruto,
      })),
      mais: int(info.paginasRestantes) > 0,
    };
  }

  private chave(x: Data) {
    const cnpj = str(row(x.orgaoEntidade).cnpj, 14);
    const ano = int(x.anoCompra);
    const seq = int(x.sequencialCompra);
    const controle = str(x.numeroControlePNCP, 40);
    if (
      !/^[0-9A-Z]{12}\d{2}$/.test(cnpj) ||
      ano < 2000 ||
      ano > 2200 ||
      !seq ||
      controle !== `${cnpj}-1-${String(seq).padStart(6, "0")}/${ano}`
    )
      throw new FonteErro("PNCP_IDENTITY");
    return { cnpj, ano, seq, controle };
  }

  normalizar(bruto: unknown): Aviso {
    const x = row(bruto);
    const { cnpj, ano, seq, controle } = this.chave(x);
    const uf = str(row(x.unidadeOrgao).ufSigla, 2);
    const situacao = SITUACOES[int(x.situacaoCompraId)];
    if (!situacao) throw new FonteErro("PNCP_SITUACAO");
    const numero = optional(x.numeroCompra);
    // O ano do certame vem do próprio número quando ele o traz ("0218/2026"): a mesma compra
    // republicada por outra plataforma sai no PNCP com `anoCompra` do ano seguinte.
    const anoDoNumero = /\/\s*(20\d\d)$/.exec(numero ?? "")?.[1];
    const ano4 = anoDoNumero ? Number(anoDoNumero) : ano;
    const processo = optional(x.processo);
    // Municipal e federal ficam fora. Estatal do Estado sai no PNCP com esfera "N".
    const chaves = !["M", "F"].includes(String(row(x.orgaoEntidade).esferaId))
      ? chavesPncp({
          uf,
          cnpj,
          processo,
          numero,
          ano: ano4,
          controle,
          linkOrigem: optional(x.linkSistemaOrigem),
        })
      : {};
    return {
      ...chaves,
      unidade: optional(row(x.unidadeOrgao).codigoUnidade),
      sistema: optional(x.usuarioNome),
      referencia: controle,
      orgao: str(row(x.orgaoEntidade).razaoSocial, 500),
      cnpj,
      processo,
      numero,
      ano: ano4,
      objeto: str(x.objetoCompra),
      uf,
      modalidade: int(x.modalidadeId),
      situacao,
      atualizadoEm: time(x.dataAtualizacaoGlobal ?? x.dataAtualizacao),
      encerramento: x.dataEncerramentoProposta ? time(x.dataEncerramentoProposta) : null,
      abertura: x.dataAberturaProposta ? time(x.dataAberturaProposta) : null,
      sessao: null,
      fuso: "PNCP sem fuso, lido como Brasília (-03:00)",
      // Zero com orçamento sigiloso nos itens vira "sigiloso" em `completar`.
      orcamento: budget(x.valorTotalEstimado, false),
      itens: [],
      arquivos: [],
      link: `${ORIGEM}/app/editais/${cnpj}/${ano}/${seq}`,
    };
  }

  async completar(bruto: unknown, parcial: unknown, sinal: AbortSignal) {
    const aviso = this.normalizar(bruto);
    const { cnpj, ano, seq } = this.chave(row(bruto));
    const base = `/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}`;
    const antes = (parcial ?? null) as { pagina: number; total: number; itens: Item[] } | null;
    const total = antes?.total ?? int(await this.get(`${base}/itens/quantidade`, sinal));
    const itens = new Map((antes?.itens ?? []).map((i) => [i.numero, i]));
    let pagina = antes?.pagina ?? 1;
    for (let bloco = 0; bloco < BLOCOS_POR_VEZ && itens.size < total; bloco++, pagina++) {
      const list =
        (await this.get(
          `${base}/itens?pagina=${pagina}&tamanhoPagina=${ITENS_POR_PAGINA}`,
          sinal,
        )) ?? [];
      if (!Array.isArray(list)) throw new FonteErro("PNCP_ITEMS");
      const antesDoBloco = itens.size;
      for (const raw of list) {
        const i = row(raw);
        const numero = int(i.numeroItem);
        itens.set(numero, {
          numero,
          descricao: str(i.descricao),
          orcamento: budget(i.valorTotal, i.orcamentoSigiloso === true),
        });
      }
      // Sem item novo e ainda faltando: a lista mudou ou a paginação repetiu.
      if (itens.size === antesDoBloco) throw new FonteErro("PNCP_ITENS_INCOMPLETOS");
    }
    if (itens.size < total) return { parcial: { pagina, total, itens: [...itens.values()] } };

    const arquivos = (await this.get(`${base}/arquivos`, sinal)) ?? [];
    if (!Array.isArray(arquivos)) throw new FonteErro("PNCP_FILES");
    for (const f of arquivos) {
      const d = row(f);
      if (d.statusAtivo !== true) continue;
      const numero = int(d.sequencialDocumento);
      aviso.arquivos.push({
        numero,
        nome: str(d.titulo, 1000),
        data: time(d.dataPublicacaoPncp),
        url: `${ORIGEM}/pncp-api/v1/orgaos/${cnpj}/compras/${ano}/${seq}/arquivos/${numero}`,
      });
    }
    // A leitura pode ter levado várias passagens: se o edital mudou no meio, recomeça.
    const atual = row(
      await this.get(`/api/consulta/v1/orgaos/${cnpj}/compras/${ano}/${seq}`, sinal),
    );
    if (time(atual.dataAtualizacaoGlobal ?? atual.dataAtualizacao) > aviso.atualizadoEm)
      throw new FonteErro("PNCP_MUDOU_NA_LEITURA");
    aviso.arquivos.sort((a, b) => a.numero - b.numero);
    aviso.itens = [...itens.values()].sort((a, b) => a.numero - b.numero);
    if (
      aviso.orcamento.situacao === "zero" &&
      aviso.itens.some((i) => i.orcamento.situacao === "sigiloso")
    )
      aviso.orcamento = { situacao: "sigiloso", valor: null };
    return { aviso };
  }
}
