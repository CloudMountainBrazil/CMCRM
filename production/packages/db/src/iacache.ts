import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import {
  abrirEnvelopeOffline,
  decryptSecret,
  encryptSecret,
  gerarParX25519,
  impressaoDaPublica,
  OFFLINE_CLOCK_SKEW_MS,
  rejectLiteralUnsafeHost,
  resolvePublicHost,
  type ConfigOfflineClara,
  type MotivoDeRecusa,
} from "integrations-security";
import type { Database } from "./types.js";

/**
 * IAcache (D17, obra CMSaaS Fase 2, contratos C2+C3) — a camada de ESTADO do modo offline, lida
 * pela API e pelo worker (mesma razão de `cmsaas-credential.ts`: uma cópia por processo divergiria).
 *
 * O que vive aqui e por quê:
 *  - o par X25519 da instalação, com a privada cifrada em `platform_iacache` (NUNCA no `.env`);
 *  - a recepção do envelope `offline-config`: a verificação é de `abrirEnvelopeOffline`
 *    (assinatura ANTES de decifrar, versão monotônica, relógio); aqui se persiste o veredito;
 *  - a leitura da configuração ativa (valida `expires_at` e o relógio a CADA leitura);
 *  - o saldo do teto e o registro do uso no outbox (`off:`+uuid);
 *  - o lote do `usage-batch`: congelar, montar, aplicar o desfecho (duplicate/accepted/rejected).
 *
 * A chave do provedor decifrada NUNCA é logada nem devolvida em estrutura que vá a log.
 */

const SINGLETON = "singleton";
export const USAGE_BATCH_MAX_ITENS = 500;
export const USAGE_BATCH_MAX_BYTES = 900_000; // o servidor aceita ≤ 1 MB
const TENTATIVAS_ATE_MORTO = 5;

// ---------------------------------------------------------------------------------------------
// Par X25519
// ---------------------------------------------------------------------------------------------

export interface ParDaInstalacao {
  publicSpkiB64: string;
  /** SHA-256 hex da SPKI: o que o admin confere no CMSaaS antes de ligar o IAcache (SEGINFO R3). */
  impressao: string;
}

/** Garante o par (gera na 1ª vez). A pública vai ao heartbeat; a privada nunca sai daqui. */
export async function garantirParIacache(db: Kysely<Database>): Promise<ParDaInstalacao> {
  const lido = await db
    .selectFrom("platform_iacache")
    .select(["public_key_spki", "private_key_encrypted"])
    .where("id", "=", SINGLETON)
    .executeTakeFirst();
  if (lido?.public_key_spki && lido.private_key_encrypted) {
    return {
      publicSpkiB64: lido.public_key_spki,
      impressao: impressaoDaPublica(lido.public_key_spki),
    };
  }
  const par = gerarParX25519();
  const cifrada = encryptSecret(par.privatePkcs8B64);
  // API e worker podem chegar aqui juntos: só o primeiro INSERT vale, o outro relê o vencedor.
  // (ON CONFLICT condicional, e não select-then-write, justamente por essa corrida.)
  await sql`
    insert into platform_iacache (id, public_key_spki, private_key_encrypted, key_created_at)
    values (${SINGLETON}, ${par.publicSpkiB64}, ${cifrada}, now())
    on conflict (id) do update
      set public_key_spki = excluded.public_key_spki,
          private_key_encrypted = excluded.private_key_encrypted,
          key_created_at = excluded.key_created_at,
          updated_at = now()
      where platform_iacache.public_key_spki is null or platform_iacache.private_key_encrypted is null
  `.execute(db);
  const final = await db
    .selectFrom("platform_iacache")
    .select(["public_key_spki"])
    .where("id", "=", SINGLETON)
    .executeTakeFirstOrThrow();
  return {
    publicSpkiB64: final.public_key_spki!,
    impressao: impressaoDaPublica(final.public_key_spki!),
  };
}

// ---------------------------------------------------------------------------------------------
// Recepção do envelope
// ---------------------------------------------------------------------------------------------

export type ResultadoDaRecepcao =
  | { aplicada: true; revogada: boolean; version: number }
  | {
      aplicada: false;
      motivo: MotivoDeRecusa | "sem_instalacao" | "sem_par" | "base_url_insegura";
    };

export interface EntradaDaRecepcao {
  envelope: unknown;
  signatureB64: string | undefined;
  /** SPKI do `kid` (a chave DIÁRIA; nunca a raiz de keyset — D18). null = kid desconhecido. */
  chavePublicaDoKid: (kid: string) => string | null;
  agora?: Date;
}

function baseUrlSegura(c: ConfigOfflineClara): boolean {
  if (c.provider === "openai" || c.provider === "anthropic") return true; // URL oficial fixa, o campo é ignorado
  try {
    const u = new URL(c.base_url);
    if (u.protocol !== "https:") return false;
    rejectLiteralUnsafeHost(u.hostname);
    return true;
  } catch {
    return false;
  }
}

/** Soma do estimado ainda NÃO prestado ao CMSaaS (pendente no outbox). */
export async function somaPendenteDoOutbox(ex: Kysely<Database>): Promise<number> {
  const r = await ex
    .selectFrom("ai_offline_outbox")
    .select(sql<string>`coalesce(sum(estimated_billed_usd), 0)::text`.as("total"))
    .where("state", "=", "pending")
    .executeTakeFirst();
  return Number(r?.total ?? 0);
}

export async function receberOfflineConfig(
  db: Kysely<Database>,
  entrada: EntradaDaRecepcao,
): Promise<ResultadoDaRecepcao> {
  const agora = entrada.agora ?? new Date();
  const par = await garantirParIacache(db); // sem par não há destinatário: gera e recusa este envelope
  return db.transaction().execute(async (trx) => {
    const estado = await trx
      .selectFrom("platform_iacache")
      .selectAll()
      .where("id", "=", SINGLETON)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const inst = await trx
      .selectFrom("platform_installation_status")
      .select("installation_id")
      .where("id", "=", SINGLETON)
      .executeTakeFirst();
    if (!inst?.installation_id) return { aplicada: false, motivo: "sem_instalacao" } as const;
    if (!estado.private_key_encrypted) return { aplicada: false, motivo: "sem_par" } as const;

    const r = abrirEnvelopeOffline({
      envelope: entrada.envelope,
      signatureB64: entrada.signatureB64,
      installationId: inst.installation_id,
      publicSpkiB64: par.publicSpkiB64,
      privatePkcs8B64: decryptSecret(estado.private_key_encrypted),
      chavePublicaDoKid: entrada.chavePublicaDoKid,
      versaoGuardada: estado.config_version,
      maiorEmitidoEmMs: estado.max_issued_at ? estado.max_issued_at.getTime() : null,
      agora,
    });
    if (!r.ok) {
      await trx
        .updateTable("platform_iacache")
        .set({
          last_refusal: r.motivo,
          last_refusal_at: agora.toISOString(),
          updated_at: agora.toISOString(),
        })
        .where("id", "=", SINGLETON)
        .execute();
      return { aplicada: false, motivo: r.motivo } as const;
    }
    const env = r.envelope;
    if (r.revoked) {
      // Revogação online: efeito imediato, versão maior, nada decifrado. NÃO revoga a chave no provedor (SEGINFO R2).
      await trx
        .updateTable("platform_iacache")
        .set({
          config_status: "revoked",
          config_version: env.version,
          config_kid: env.kid,
          config_issued_at: env.issued_at,
          config_expires_at: env.expires_at,
          config_encrypted: null,
          max_issued_at: new Date(
            Math.max(estado.max_issued_at?.getTime() ?? 0, Date.parse(env.issued_at)),
          ).toISOString(),
          last_refusal: null,
          updated_at: agora.toISOString(),
        })
        .where("id", "=", SINGLETON)
        .execute();
      return { aplicada: true, revogada: true, version: env.version } as const;
    }
    if (!baseUrlSegura(r.config)) {
      await trx
        .updateTable("platform_iacache")
        .set({
          last_refusal: "base_url_insegura",
          last_refusal_at: agora.toISOString(),
          updated_at: agora.toISOString(),
        })
        .where("id", "=", SINGLETON)
        .execute();
      return { aplicada: false, motivo: "base_url_insegura" } as const;
    }
    // O faturado da emissão já inclui o que foi ENVIADO; só o pendente continua a descontar do teto.
    const pendente = await somaPendenteDoOutbox(trx);
    await trx
      .updateTable("platform_iacache")
      .set({
        config_status: "active",
        config_version: env.version,
        config_kid: env.kid,
        config_issued_at: env.issued_at,
        config_expires_at: env.expires_at,
        config_encrypted: encryptSecret(JSON.stringify(r.config)),
        offline_usage_usd: pendente.toFixed(8),
        max_issued_at: new Date(
          Math.max(estado.max_issued_at?.getTime() ?? 0, Date.parse(env.issued_at)),
        ).toISOString(),
        last_refusal: null,
        updated_at: agora.toISOString(),
      })
      .where("id", "=", SINGLETON)
      .execute();
    return { aplicada: true, revogada: false, version: env.version } as const;
  });
}

/** 403 de suspensão tem o mesmo efeito de um envelope revogado (§1): para na hora, sem esperar as 72 h. */
export async function revogarConfigOffline(
  db: Kysely<Database>,
  motivo: string,
  agora: Date = new Date(),
): Promise<void> {
  await db
    .updateTable("platform_iacache")
    .set({
      config_status: "revoked",
      config_encrypted: null,
      last_refusal: motivo,
      last_refusal_at: agora.toISOString(),
      updated_at: agora.toISOString(),
    })
    .where("id", "=", SINGLETON)
    .where("config_status", "=", "active")
    .execute();
}

/** O que o heartbeat declara: a versão aplicada (0 = nenhuma). */
export async function versaoOfflineAplicada(db: Kysely<Database>): Promise<number> {
  const r = await db
    .selectFrom("platform_iacache")
    .select(["config_version", "config_status"])
    .where("id", "=", SINGLETON)
    .executeTakeFirst();
  return r && r.config_status === "active" ? r.config_version : 0;
}

// ---------------------------------------------------------------------------------------------
// Leitura da configuração ativa + registro de uso
// ---------------------------------------------------------------------------------------------

export interface ConfigOfflineEmUso {
  version: number;
  expiresAt: Date;
  config: ConfigOfflineClara;
  /** Faturado na emissão + estimado offline já gasto, contra o teto mensal faturado. */
  saldoUsd: number;
}

/**
 * Configuração utilizável AGORA, ou null. Falha fechado: sem envelope, revogado, vencido,
 * relógio voltado (> 5 min antes do maior `issued_at` visto) ou claro que não decifra.
 */
export async function lerConfigOfflineAtiva(
  ex: Kysely<Database>,
  agora: Date = new Date(),
): Promise<ConfigOfflineEmUso | null> {
  const e = await ex
    .selectFrom("platform_iacache")
    .select([
      "config_status",
      "config_version",
      "config_expires_at",
      "config_encrypted",
      "max_issued_at",
      "offline_usage_usd",
    ])
    .where("id", "=", SINGLETON)
    .executeTakeFirst();
  if (!e || e.config_status !== "active" || !e.config_encrypted || !e.config_expires_at)
    return null;
  if (agora.getTime() >= e.config_expires_at.getTime()) return null;
  if (e.max_issued_at && agora.getTime() < e.max_issued_at.getTime() - OFFLINE_CLOCK_SKEW_MS)
    return null;
  let config: ConfigOfflineClara;
  try {
    config = JSON.parse(decryptSecret(e.config_encrypted)) as ConfigOfflineClara;
  } catch {
    return null;
  }
  const saldoUsd =
    config.monthly_budget_billed_usd -
    config.cycle_billed_at_issue_usd -
    Number(e.offline_usage_usd);
  return { version: e.config_version, expiresAt: e.config_expires_at, config, saldoUsd };
}

export interface UsoParaOutbox {
  itemId: string;
  occurredAt: string;
  offlineConfigVersion: number;
  taskType: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
  status: string;
  actorRef: string | null;
  agentKey: string | null;
  triggerType: string | null;
  estimatedBilledUsd: number;
}

/**
 * RESERVA ATÔMICA do teto: soma `usd` ao acumulado numa única instrução, SÓ se (acumulado + usd) ainda
 * couber no limite (orçamento − faturado na emissão) da versão ativa. Sem leitura-depois-escrita:
 * chamadas concorrentes não passam juntas pelo mesmo saldo. false = não coube / config trocada.
 */
export async function reservarTetoOffline(db: Kysely<Database>, usd: number): Promise<boolean> {
  const em = await lerConfigOfflineAtiva(db);
  if (!em) return false;
  const limite = em.config.monthly_budget_billed_usd - em.config.cycle_billed_at_issue_usd;
  const r = await sql<{ id: string }>`
    update platform_iacache
       set offline_usage_usd = offline_usage_usd + ${usd.toFixed(8)}::numeric
     where id = ${SINGLETON}
       and config_status = 'active'
       and config_version = ${em.version}
       and offline_usage_usd + ${usd.toFixed(8)}::numeric <= ${limite.toFixed(8)}::numeric
    returning id
  `.execute(db);
  return (r.rows?.length ?? 0) > 0;
}

/**
 * Devolve uma reserva que não virou uso. Nunca deixa o acumulado negativo. `version` é a versão da
 * config SOB A QUAL a reserva foi feita: só libera se ela ainda for a vigente. Um envelope novo
 * reinicia o acumulado (`offline_usage_usd` = pendente do outbox); devolver então a reserva de uma
 * config antiga abateria o teto da config nova. Versão antiga = não faz nada (devolve false).
 */
export async function liberarTetoOffline(
  db: Kysely<Database>,
  usd: number,
  version: number,
): Promise<boolean> {
  const r = await sql<{ id: string }>`
    update platform_iacache
       set offline_usage_usd = greatest(0, offline_usage_usd - ${usd.toFixed(8)}::numeric)
     where id = ${SINGLETON}
       and config_version = ${version}
    returning id
  `.execute(db);
  return (r.rows?.length ?? 0) > 0;
}

/**
 * Outbox + acumulado do teto na MESMA transação: o gasto não existe sem estar declarado. `reservadoUsd`
 * é a reserva já somada por `reservarTetoOffline`: sai e entra o custo real (sem reserva = 0, o caminho
 * antigo de soma direta).
 */
export async function registrarUsoOffline(
  db: Kysely<Database>,
  uso: UsoParaOutbox,
  reservadoUsd = 0,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto("ai_offline_outbox")
      .values({
        item_id: uso.itemId,
        occurred_at: uso.occurredAt,
        offline_config_version: uso.offlineConfigVersion,
        task_type: uso.taskType,
        provider: uso.provider,
        model: uso.model,
        input_tokens: uso.inputTokens,
        output_tokens: uso.outputTokens,
        cache_read_tokens: uso.cacheReadTokens,
        cache_write_tokens: uso.cacheWriteTokens,
        duration_ms: uso.durationMs,
        status: uso.status,
        actor_ref: uso.actorRef,
        agent_key: uso.agentKey,
        trigger_type: uso.triggerType,
        estimated_billed_usd: uso.estimatedBilledUsd.toFixed(8),
      })
      .execute();
    await trx
      .updateTable("platform_iacache")
      .set({
        offline_usage_usd: sql`greatest(0, offline_usage_usd - ${reservadoUsd.toFixed(8)}::numeric + ${uso.estimatedBilledUsd.toFixed(8)}::numeric)`,
      })
      .where("id", "=", SINGLETON)
      .execute();
  });
}

/** Monta o `OfflineFallback` do gateway a partir do banco (null quando não há configuração utilizável). */
export async function construirOfflineFallback(db: Kysely<Database>, agora: Date = new Date()) {
  const em = await lerConfigOfflineAtiva(db, agora);
  if (!em) return undefined;
  const c = em.config;
  return {
    config: {
      version: em.version,
      expiresAt: em.expiresAt,
      provider: c.provider,
      model: c.model,
      baseUrl: c.base_url,
      apiKey: c.api_key,
      taskModels: c.task_models,
      prices: c.prices_billed_per_1m,
    },
    reservarTeto: (usd: number) => reservarTetoOffline(db, usd),
    // a versão é a da config que originou as reservas deste fallback (`em.version`), não a vigente ao liberar
    liberarTeto: async (usd: number) => {
      await liberarTetoOffline(db, usd, em.version);
    },
    registrarUso: (uso: UsoParaOutbox, reservadoUsd: number) =>
      registrarUsoOffline(db, uso, reservadoUsd),
    resolverHost: resolvePublicHost,
  };
}

// ---------------------------------------------------------------------------------------------
// usage-batch
// ---------------------------------------------------------------------------------------------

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
