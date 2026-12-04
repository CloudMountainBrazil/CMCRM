import { createHash, createHmac } from "node:crypto";
import { readFileSync, promises as fs } from "node:fs";
import path from "node:path";

/**
 * AUD12, item 2 — registro das eliminações FORA do banco do CMCRM.
 *
 * Um restore de dump devolve o titular eliminado depois do dump, e o registro que o produto guarda
 * no banco (`data_subject_requests`, `audit_log`) vai embora junto. Este livro-razão mora no volume
 * do worker (papel de retenção), que NÃO é restaurado com o Postgres e tem backup próprio.
 *
 * - **Só ids**: organização, tipo (`pessoa`/`lead`/`usuario`), id do titular, id do pedido, data e
 *   origem. Nenhum e-mail, telefone ou nome.
 * - **Append-only e verificável**: um JSON por linha, aberto só com `O_APPEND`; cada linha leva
 *   `prev` (hash da anterior) e `hash` = HMAC-SHA256(chave, prev|campos) (SHA-256 puro sem chave).
 *   Alterar, apagar ou reordenar uma linha do meio quebra a cadeia (`verifyErasureLedger`). Cortar as
 *   últimas linhas só se vê comparando com o backup (`head` no retorno da verificação).
 * - **Rotação por tamanho**: segmentos `erasure-ledger-NNNNNN.jsonl`; a cadeia atravessa os segmentos.
 * - Diretório 0700 e arquivos 0600 (só o dono: o usuário do worker).
 */
export type ErasureKind = "pessoa" | "lead" | "usuario";
export type ErasureOrigin = "eliminacao" | "reaplicacao";

export interface ErasureLedgerEntry {
  seq: number;
  ts: string;
  org: string;
  tipo: ErasureKind;
  id: string;
  origem: ErasureOrigin;
  pedido: string | null;
  prev: string;
  hash: string;
}

export interface ErasureLedgerConfig {
  dir: string;
  /** Chave do HMAC. Sem ela a cadeia é SHA-256 puro (detecta erro, não adulteração refeita). */
  hmacKey?: string;
  /** Rotaciona quando o segmento passa deste tamanho (padrão 1 MiB). */
  maxSegmentBytes?: number;
}

export const GENESIS = "0".repeat(64);
const SEG_RE = /^erasure-ledger-(\d{6})\.jsonl$/;
const segName = (n: number) => `erasure-ledger-${String(n).padStart(6, "0")}.jsonl`;

const chainHash = (cfg: ErasureLedgerConfig, e: Omit<ErasureLedgerEntry, "hash">): string => {
  const body = JSON.stringify([e.seq, e.ts, e.org, e.tipo, e.id, e.origem, e.pedido]);
  const data = `${e.prev}|${body}`;
  return cfg.hmacKey
    ? createHmac("sha256", cfg.hmacKey).update(data).digest("hex")
    : createHash("sha256").update(data).digest("hex");
};

async function segments(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => SEG_RE.test(f)).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

function parseLines(text: string): string[] {
  return text.split("\n").filter((l) => l.length > 0);
}

export interface LedgerVerification {
  ok: boolean;
  entries: ErasureLedgerEntry[];
  /** Última linha válida (para conferir com o backup). */
  head: { seq: number; hash: string } | null;
  error?: { segment: string; line: number; reason: string };
}

export async function verifyErasureLedger(cfg: ErasureLedgerConfig): Promise<LedgerVerification> {
  const entries: ErasureLedgerEntry[] = [];
  let prev: string | null = null;
  for (const seg of await segments(cfg.dir)) {
    const lines = parseLines(await fs.readFile(path.join(cfg.dir, seg), "utf8"));
    for (let i = 0; i < lines.length; i++) {
      const fail = (reason: string): LedgerVerification => ({
        ok: false,
        entries,
        head: entries.length ? { seq: entries.at(-1)!.seq, hash: entries.at(-1)!.hash } : null,
        error: { segment: seg, line: i + 1, reason },
      });
      let e: ErasureLedgerEntry;
      try {
        e = JSON.parse(lines[i]!) as ErasureLedgerEntry;
      } catch (err) {
        return fail(`linha não é JSON (${err instanceof Error ? err.name : "erro"})`);
      }
      if (prev !== null && e.prev !== prev) return fail("encadeamento quebrado (prev)");
      if (prev !== null && e.seq !== entries.at(-1)!.seq + 1) return fail("sequência quebrada");
      if (chainHash(cfg, e) !== e.hash) return fail("hash não confere (linha alterada)");
      entries.push(e);
      prev = e.hash;
    }
  }
  return {
    ok: true,
    entries,
    head: entries.length ? { seq: entries.at(-1)!.seq, hash: entries.at(-1)!.hash } : null,
  };
}

/** Exclusão mútua entre processos: `wx` é atômico; trava velha (> 30 s) é refeita. */
async function withLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const lock = path.join(dir, ".lock");
  for (let tries = 0; ; tries++) {
    try {
      const h = await fs.open(lock, "wx", 0o600);
      await h.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const st = await fs.stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 30_000) await fs.unlink(lock).catch(() => undefined);
      else if (tries > 200)
        throw new Error("livro-razão de eliminações travado por outro processo", { cause: e });
      else await new Promise((r) => setTimeout(r, 25));
    }
  }
  try {
    return await fn();
  } finally {
    await fs.unlink(lock).catch(() => undefined);
  }
}

export interface AppendInput {
  org: string;
  tipo: ErasureKind;
  id: string;
  origem: ErasureOrigin;
  pedido?: string | null;
  now?: Date;
}

/**
 * Acrescenta uma linha. Para `origem = "eliminacao"` é idempotente: se (org, tipo, id) já tem uma
 * eliminação registrada, devolve a existente sem gravar (repetir a eliminação não duplica).
 * Recusa gravar sobre um livro adulterado: a verificação roda antes.
 */
export async function appendErasure(
  cfg: ErasureLedgerConfig,
  input: AppendInput,
): Promise<{ entry: ErasureLedgerEntry; appended: boolean }> {
  await fs.mkdir(cfg.dir, { recursive: true, mode: 0o700 });
  return withLock(cfg.dir, async () => {
    const v = await verifyErasureLedger(cfg);
    if (!v.ok) {
      throw new Error(
        `livro-razão de eliminações inválido (${v.error!.segment}:${v.error!.line} ${v.error!.reason})`,
      );
    }
    if (input.origem === "eliminacao") {
      const dup = v.entries.find(
        (e) =>
          e.org === input.org &&
          e.tipo === input.tipo &&
          e.id === input.id &&
          e.origem === "eliminacao",
      );
      if (dup) return { entry: dup, appended: false };
    }
    const last = v.entries.at(-1);
    const segs = await segments(cfg.dir);
    let current = segs.at(-1) ?? segName(1);
    const size = segs.length ? (await fs.stat(path.join(cfg.dir, current))).size : 0;
    if (segs.length && size >= (cfg.maxSegmentBytes ?? 1_048_576)) {
      current = segName(Number(SEG_RE.exec(current)![1]) + 1);
    }
    const base = {
      seq: (last?.seq ?? 0) + 1,
      ts: (input.now ?? new Date()).toISOString(),
      org: input.org,
      tipo: input.tipo,
      id: input.id,
      origem: input.origem,
      pedido: input.pedido ?? null,
      prev: last?.hash ?? GENESIS,
    };
    const entry: ErasureLedgerEntry = { ...base, hash: chainHash(cfg, base) };
    const fh = await fs.open(path.join(cfg.dir, current), "a", 0o600);
    try {
      await fh.appendFile(JSON.stringify(entry) + "\n");
      await fh.sync();
    } finally {
      await fh.close();
    }
    return { entry, appended: true };
  });
}

/** Eliminações (origem `eliminacao`) gravadas DEPOIS de `since`, na ordem. Recusa livro adulterado. */
export async function readErasuresSince(
  cfg: ErasureLedgerConfig,
  since: Date,
): Promise<ErasureLedgerEntry[]> {
  const v = await verifyErasureLedger(cfg);
  if (!v.ok) {
    throw new Error(
      `livro-razão de eliminações inválido (${v.error!.segment}:${v.error!.line} ${v.error!.reason})`,
    );
  }
  return v.entries.filter((e) => e.origem === "eliminacao" && new Date(e.ts) > since);
}

/**
 * Config do livro a partir do ambiente do worker. A chave do HMAC (AUD14, item 4) vem de ARQUIVO:
 * `ERASURE_LEDGER_HMAC_KEY_FILE` aponta para um segredo montado só no worker (0400, dono o uid do
 * worker), fora do `worker.env` e de qualquer backup do registro. `ERASURE_LEDGER_HMAC_KEY` (valor
 * direto no ambiente) segue aceita para dev e teste, mas o arquivo tem precedência. Arquivo
 * indicado e ilegível é erro (não cai em SHA-256 puro em silêncio); arquivo vazio (`/dev/null`) =
 * sem chave, como antes. Nunca loga a chave.
 */
export function erasureLedgerConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ErasureLedgerConfig {
  const dir = env.ERASURE_LEDGER_DIR ?? "/var/lib/cmcrm/erasure-ledger";
  const file = env.ERASURE_LEDGER_HMAC_KEY_FILE;
  let key = env.ERASURE_LEDGER_HMAC_KEY ?? "";
  if (file) {
    try {
      key = readFileSync(file, "utf8").replace(/\r?\n$/, "");
    } catch (e) {
      throw new Error(
        `ERASURE_LEDGER_HMAC_KEY_FILE ilegível (${(e as NodeJS.ErrnoException).code ?? "erro"}): ${file}`,
        { cause: e },
      );
    }
  }
  return { dir, ...(key ? { hmacKey: key } : {}) };
}
