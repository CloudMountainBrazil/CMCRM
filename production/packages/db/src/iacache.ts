import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Database } from "./types.js";

/**
 * IAcache (D17) DESLIGADO (dono, 22/12/2026; parecer jurídico, questão 20): não há mais envelope,
 * chave de provedor nem chamada direta. Fica só a prestação de contas do uso que já aconteceu:
 * o outbox `ai_offline_outbox` segue até o `usage-batch` esvaziá-lo. Nada novo entra nele.
 */

const SINGLETON = "singleton";
export const USAGE_BATCH_MAX_ITENS = 500;
export const USAGE_BATCH_MAX_BYTES = 900_000; // o servidor aceita ≤ 1 MB
const TENTATIVAS_ATE_MORTO = 5;

/** Soma do estimado ainda NÃO prestado ao CMSaaS (pendente no outbox). */
export async function somaPendenteDoOutbox(ex: Kysely<Database>): Promise<number> {
  const r = await ex
    .selectFrom("ai_offline_outbox")
    .select(sql<string>`coalesce(sum(estimated_billed_usd), 0)::text`.as("total"))
    .where("state", "=", "pending")
    .executeTakeFirst();
  return Number(r?.total ?? 0);
}

export interface LinhaDoOutbox {
  id: string;
  item_id: string;
  occurred_at: Date;
  offline_config_version: number;
  task_type: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  duration_ms: number;
  status: string;
  actor_ref: string | null;
  agent_key: string | null;
  trigger_type: string | null;
  estimated_billed_usd: string;
  batch_id: string | null;
  batch_sequence: string | null;
}

export interface LoteCongelado {
  batchId: string;
  sequence: number;
  linhas: LinhaDoOutbox[];
}

/**
 * Congela o próximo lote. Lote já congelado e não confirmado vai PRIMEIRO e com o MESMO conteúdo
 * (o servidor compara `items_sha256` do mesmo `batch_id`). Sem nenhum, congela até 500 pendentes.
 */
export async function proximoLote(db: Kysely<Database>): Promise<LoteCongelado | null> {
  return db.transaction().execute(async (trx) => {
    const congelado = await trx
      .selectFrom("ai_offline_outbox")
      .select(["batch_id", "batch_sequence"])
      .where("state", "=", "pending")
      .where("batch_id", "is not", null)
      .orderBy("batch_sequence")
      .limit(1)
      .forUpdate()
      .executeTakeFirst();
    if (congelado?.batch_id) {
      const linhas = await trx
        .selectFrom("ai_offline_outbox")
        .selectAll()
        .where("batch_id", "=", congelado.batch_id)
        .where("state", "=", "pending")
        .orderBy("occurred_at")
        .orderBy("item_id")
        .execute();
      return {
        batchId: congelado.batch_id,
        sequence: Number(congelado.batch_sequence),
        linhas: linhas as unknown as LinhaDoOutbox[],
      };
    }
    const livres = await trx
      .selectFrom("ai_offline_outbox")
      .selectAll()
      .where("state", "=", "pending")
      .where("batch_id", "is", null)
      .orderBy("occurred_at")
      .orderBy("item_id")
      .limit(USAGE_BATCH_MAX_ITENS)
      .forUpdate()
      .execute();
    // Corta pelo limite de bytes do servidor ANTES de congelar (depois de congelado, o conteúdo não muda).
    let bytes = 1024;
    let corte = 0;
    for (const l of livres) {
      bytes +=
        Buffer.byteLength(JSON.stringify(itemDoLote(l as unknown as LinhaDoOutbox)), "utf8") + 1;
      if (bytes > USAGE_BATCH_MAX_BYTES) break;
      corte++;
    }
    livres.length = Math.max(corte, Math.min(1, livres.length));
    if (livres.length === 0) return null;
    // Garante a linha única (sem par ainda) antes de numerar.
    await sql`insert into platform_iacache (id) values (${SINGLETON}) on conflict (id) do nothing`.execute(
      trx,
    );
    const seq = await trx
      .updateTable("platform_iacache")
      .set({ usage_batch_sequence: sql`usage_batch_sequence + 1` })
      .where("id", "=", SINGLETON)
      .returning("usage_batch_sequence")
      .executeTakeFirstOrThrow();
    const batchId = randomUUID();
    await trx
      .updateTable("ai_offline_outbox")
      .set({ batch_id: batchId, batch_sequence: seq.usage_batch_sequence })
      .where(
        "id",
        "in",
        livres.map((l) => l.id),
      )
      .execute();
    return {
      batchId,
      sequence: Number(seq.usage_batch_sequence),
      linhas: livres.map((l) => ({
        ...l,
        batch_id: batchId,
        batch_sequence: seq.usage_batch_sequence,
      })) as unknown as LinhaDoOutbox[],
    };
  });
}

function itemDoLote(l: LinhaDoOutbox) {
  return {
    item_id: l.item_id,
    occurred_at: l.occurred_at.toISOString(),
    offline_config_version: l.offline_config_version,
    task_type: l.task_type,
    provider: l.provider,
    model: l.model,
    input_tokens: l.input_tokens,
    output_tokens: l.output_tokens,
    cache_read_tokens: l.cache_read_tokens,
    cache_write_tokens: l.cache_write_tokens,
    duration_ms: l.duration_ms,
    status: l.status,
    actor_ref: l.actor_ref,
    agent_key: l.agent_key,
    trigger_type: l.trigger_type,
    estimated_billed_usd: Number(l.estimated_billed_usd),
  };
}

/** Corpo do `usage-batch` (§3). `sent_at` é o único campo que muda no reenvio. */
export function montarCorpoDoLote(
  lote: LoteCongelado,
  installationId: string,
  sentAt: Date,
): string {
  return JSON.stringify({
    type: "cmsaas.usage_batch",
    schema_version: 1,
    installation_id: installationId,
    batch_id: lote.batchId,
    sequence: lote.sequence,
    sent_at: sentAt.toISOString(),
    items: lote.linhas.map(itemDoLote),
  });
}

/** Corta o lote para caber no limite de bytes do servidor (1 MB), antes de congelar o conteúdo. */
export function cabeNoLimite(corpo: string): boolean {
  return Buffer.byteLength(corpo, "utf8") <= USAGE_BATCH_MAX_BYTES;
}

export type DesfechoDoLote =
  | {
      tipo: "concluido";
      apagar: string[];
      mortos: Array<{ itemId: string; motivo: string }>;
      duplicado: boolean;
    }
  | { tipo: "refazer_lote" }
  | { tipo: "tentar_depois"; erro: string; definitivo: boolean };

/**
 * Resposta do servidor → o que fazer com as linhas. Pura (testável sem banco):
 *  - 200: `duplicate`/`accepted`/`duplicates` apagam; só `rejected` fica morto, com o motivo;
 *  - 409 (batch_conflict): conteúdo divergiu do mesmo batch_id → refaz o lote com batch_id novo
 *    (o dedupe por `item_id` no servidor impede cobrança dupla);
 *  - 4xx de contrato: tenta de novo até o limite, depois morre (sem laço infinito);
 *  - 0/408/429/5xx: tenta no próximo ciclo.
 */
export function decidirDesfechoDoLote(
  status: number,
  corpo: unknown,
  itemIds: string[],
  tentativas: number,
): DesfechoDoLote {
  const c = corpo !== null && typeof corpo === "object" ? (corpo as Record<string, unknown>) : {};
  if (status === 200 && c.success === true) {
    const rejeitados = (Array.isArray(c.rejected) ? c.rejected : [])
      .map((r) => (r !== null && typeof r === "object" ? (r as Record<string, unknown>) : {}))
      .filter((r) => typeof r.item_id === "string" && itemIds.includes(r.item_id as string))
      .map((r) => ({
        itemId: r.item_id as string,
        motivo: String(r.reason ?? "rejeitado").slice(0, 200),
      }));
    const mortos = c.duplicate === true ? [] : rejeitados;
    const ids = new Set(mortos.map((m) => m.itemId));
    return {
      tipo: "concluido",
      apagar: itemIds.filter((i) => !ids.has(i)),
      mortos,
      duplicado: c.duplicate === true,
    };
  }
  if (status === 409 && c.code === "batch_conflict") return { tipo: "refazer_lote" };
  const sufixo = typeof c.code === "string" ? " " + c.code : "";
  const erro = ("HTTP " + status + sufixo).slice(0, 200);
  const contrato = status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
  return {
    tipo: "tentar_depois",
    erro,
    definitivo: contrato && tentativas + 1 >= TENTATIVAS_ATE_MORTO,
  };
}

export async function aplicarDesfechoDoLote(
  db: Kysely<Database>,
  lote: LoteCongelado,
  d: DesfechoDoLote,
  agora: Date = new Date(),
): Promise<void> {
  const ids = lote.linhas.map((l) => l.item_id);
  await db.transaction().execute(async (trx) => {
    if (d.tipo === "concluido") {
      if (d.apagar.length)
        await trx.deleteFrom("ai_offline_outbox").where("item_id", "in", d.apagar).execute();
      for (const m of d.mortos) {
        await trx
          .updateTable("ai_offline_outbox")
          .set({
            state: "dead",
            dead_reason: m.motivo,
            dead_at: agora.toISOString(),
            last_attempt_at: agora.toISOString(),
          })
          .where("item_id", "=", m.itemId)
          .execute();
      }
    } else if (d.tipo === "refazer_lote") {
      await trx
        .updateTable("ai_offline_outbox")
        .set({ batch_id: null, batch_sequence: null, last_attempt_at: agora.toISOString() })
        .where("item_id", "in", ids)
        .execute();
    } else if (d.definitivo) {
      await trx
        .updateTable("ai_offline_outbox")
        .set({
          state: "dead",
          dead_reason: `recusado: ${d.erro}`,
          dead_at: agora.toISOString(),
          last_error: d.erro,
          last_attempt_at: agora.toISOString(),
          attempts: sql`attempts + 1`,
        })
        .where("item_id", "in", ids)
        .execute();
    } else {
      await trx
        .updateTable("ai_offline_outbox")
        .set({
          last_error: d.erro,
          last_attempt_at: agora.toISOString(),
          attempts: sql`attempts + 1`,
        })
        .where("item_id", "in", ids)
        .execute();
    }
  });
}

export async function tentativasDoLote(db: Kysely<Database>, lote: LoteCongelado): Promise<number> {
  const r = await db
    .selectFrom("ai_offline_outbox")
    .select(sql<number>`coalesce(max(attempts), 0)`.as("n"))
    .where("batch_id", "=", lote.batchId)
    .executeTakeFirst();
  return Number(r?.n ?? 0);
}
