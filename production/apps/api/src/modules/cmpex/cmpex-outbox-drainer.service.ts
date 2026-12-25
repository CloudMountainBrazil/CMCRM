import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { resolveCmpexPairKey, withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  CMPEX_INTEGRATION_KEY,
  lerConfig,
  urlDeEventos,
  validarEventsUrl,
} from "./cmpex-config.js";

/**
 * CMPEX F7, K1-CRM-B (C2) — o drenador do outbox de eventos de venda: entrega `cmpex_outbox` ao CMPEX.
 *
 * ## Regras que o desenho garante
 * - **Os mesmos bytes, sempre.** O corpo do POST é `payload_bytes` como gravado no gatilho (imutável
 *   por trigger de banco). Repetir a entrega envia byte a byte o mesmo corpo; o CMPEX decide
 *   "repetição neutra" ou "conteúdo divergente" comparando.
 * - **Ordem e contiguidade por oportunidade.** A revisão N só sai quando todas as anteriores da MESMA
 *   oportunidade estão `sent`. Uma rejeitada trava só aquela oportunidade; as demais seguem.
 * - **A entrega nunca derruba o fato.** O gatilho só grava; este serviço roda assíncrono. CMPEX
 *   parado = fila crescendo, nunca erro em `moveStage`.
 * - **Rejeição permanente é isolada e auditável.** 4xx (exceto 401/403/408/429) = `rejected`; a
 *   retomada é explícita, por um administrador, e deixa linha em `audit_log`.
 * - **Sem eco de resposta.** Só o código curto (`http_503`, `transport`) é guardado; nunca o corpo.
 * - **Sem redirecionamento.** `redirect: "manual"`: a chave do par não vai para onde o CMPEX não disse.
 *
 * Rota (A3): o receptor é definido pelo CMPEX — `POST {endereço do par}/api/external/cmcrm/v1/eventos`.
 * O endereço do par (`eventsUrl`) é configuração sem valor de fábrica; o caminho é constante.
 * Recibo: o CMPEX responde 2xx com `protocolo`; guardamos só ele (nunca o corpo inteiro).
 *
 * Credencial de SAÍDA (A4): `platform_cmpex_pair` (AES-256-GCM, a mesma chave das demais integrações),
 * entregue pelo CMSaaS no campo `pair_key_cmpex` da licença assinada. Vai no cabeçalho `X-Pair-Key`;
 * nunca em log. Sem chave (par revogado) nada sai e a fila espera.
 */
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const LEASE_MS = 2 * 60_000;
const BATCH = 50;
const MAX_RODADAS = 20;
const TIMEOUT_MS = 10_000;
const DEFAULT_INTERVAL_MS = 30_000;

/** Parado: recusado, pausado, ou na fila depois de já ter falhado. */
function travado(evento: { state: string; attempts: unknown }): boolean {
  if (evento.state === "rejected" || evento.state === "paused") return true;
  return evento.state === "pending" && Number(evento.attempts) > 0;
}

export function cmpexBackoffMs(failedAttempts: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(0, failedAttempts - 1), MAX_DELAY_MS);
}

/**
 * O recibo do CMPEX traz `protocolo` (A3). Só esse campo é guardado, limitado e sem caracteres de
 * controle; corpo ausente, ilegível ou sem `protocolo` vira `null` (a entrega já foi aceita pelo 2xx).
 */
async function lerProtocolo(res: Response): Promise<string | null> {
  try {
    const corpo = (await res.json()) as { protocolo?: unknown } | null;
    const p = corpo && typeof corpo === "object" ? corpo.protocolo : undefined;
    if (typeof p !== "string") return null;
    const limpo = p.trim();
    return /^[\x21-\x7e]{1,128}$/.test(limpo) ? limpo : null;
  } catch {
    return null;
  }
}

export interface CmpexDrain {
  sent: number;
  retried: number;
  rejected: number;
}

type Entrega =
  | { tipo: "enviado"; protocolo: string | null }
  | { tipo: "rejeitado"; codigo: string }
  | { tipo: "repetir"; codigo: string };

/** Injetável para teste (simulador local do CMPEX); em produção é o `fetch` global. */
export type CmpexFetch = (url: string, init: RequestInit) => Promise<Response>;

@Injectable()
export class CmpexOutboxDrainerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("CmpexOutbox");
  private timer: NodeJS.Timeout | undefined;
  /** Troque nos testes por um simulador. Marcado como simulador: não é homologação. */
  fetchImpl: CmpexFetch = (url, init) => fetch(url, init);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  onApplicationBootstrap(): void {
    const raw = process.env.CMPEX_OUTBOX_DRAIN_INTERVAL_MS;
    const every = raw === undefined ? DEFAULT_INTERVAL_MS : Number(raw);
    if (!Number.isFinite(every) || every <= 0) return;
    this.timer = setInterval(() => {
      this.drainAll().catch((err: unknown) =>
        this.logger.error(
          `falha ao drenar o outbox do CMPEX: ${err instanceof Error ? err.name : "erro"}`,
        ),
      );
    }, every);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** O único trecho entre organizações lê SÓ `organization_id` das linhas devidas. */
  async drainAll(now: Date = new Date()): Promise<CmpexDrain> {
    const total: CmpexDrain = { sent: 0, retried: 0, rejected: 0 };
    const orgs = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("cmpex_outbox")
        .select("organization_id")
        .distinct()
        .where("state", "=", "pending")
        .where("next_attempt_at", "<=", now)
        .execute(),
    );
    for (const { organization_id } of orgs) {
      const r = await this.drainOrganization(organization_id, now);
      total.sent += r.sent;
      total.retried += r.retried;
      total.rejected += r.rejected;
    }
    return total;
  }

  private async destino(organizationId: string): Promise<{ url: string; chave: string } | null> {
    const linha = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("integration_settings")
        .select(["enabled", "config"])
        .where("integration_key", "=", CMPEX_INTEGRATION_KEY)
        .executeTakeFirst(),
    );
    if (!linha?.enabled) return null;
    const { eventsUrl } = lerConfig(linha.config);
    if (!eventsUrl || validarEventsUrl(eventsUrl) !== null) return null;
    // A4: a chave é a da licença assinada (par CMPEX ativo), decifrada na hora do uso.
    const chave = await resolveCmpexPairKey(this.db);
    return chave ? { url: urlDeEventos(eventsUrl), chave } : null;
  }

  async drainOrganization(organizationId: string, now: Date = new Date()): Promise<CmpexDrain> {
    const destino = await this.destino(organizationId);
    if (!destino) return { sent: 0, retried: 0, rejected: 0 };
    const total: CmpexDrain = { sent: 0, retried: 0, rejected: 0 };

    for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
      const devidas = await withTenant(this.db, { organizationId }, async (trx) => {
        // Só a MENOR revisão pendente de cada oportunidade, e só se nenhuma anterior estiver
        // rejeitada, pausada ou ainda sem entrega: contiguidade.
        const rows = await trx
          .selectFrom("cmpex_outbox as o")
          .select(["o.id", "o.event_id", "o.payload_bytes", "o.payload_sha256", "o.attempts"])
          .where("o.state", "=", "pending")
          .where("o.next_attempt_at", "<=", now)
          .where(
            sql<boolean>`not exists (
              select 1 from cmpex_outbox p
               where p.organization_id = o.organization_id
                 and p.opportunity_id = o.opportunity_id
                 and p.revision < o.revision
                 and p.state <> 'sent')`,
          )
          .orderBy("o.seq", "asc")
          .limit(BATCH)
          .forUpdate()
          .skipLocked()
          .execute();
        if (rows.length > 0) {
          await trx
            .updateTable("cmpex_outbox")
            .set({ next_attempt_at: new Date(now.getTime() + LEASE_MS).toISOString() })
            .where(
              "id",
              "in",
              rows.map((r) => r.id),
            )
            .execute();
        }
        return rows;
      });
      if (devidas.length === 0) break;

      for (const row of devidas) {
        const resultado = await this.entregar(
          destino,
          row.event_id,
          row.payload_bytes as unknown as Buffer,
          row.payload_sha256,
        );
        await withTenant(this.db, { organizationId }, async (trx) => {
          if (resultado.tipo === "enviado") {
            await trx
              .updateTable("cmpex_outbox")
              .set({
                state: "sent",
                delivered_at: now.toISOString(),
                last_error_code: null,
                attempts: Number(row.attempts) + 1,
                receipt: JSON.stringify({ status: "accepted", protocolo: resultado.protocolo }),
              })
              .where("id", "=", row.id)
              .where("state", "=", "pending")
              .execute();
          } else if (resultado.tipo === "rejeitado") {
            await trx
              .updateTable("cmpex_outbox")
              .set({
                state: "rejected",
                last_error_code: resultado.codigo,
                attempts: Number(row.attempts) + 1,
              })
              .where("id", "=", row.id)
              .where("state", "=", "pending")
              .execute();
          } else {
            const attempts = Number(row.attempts) + 1;
            await trx
              .updateTable("cmpex_outbox")
              .set({
                attempts,
                last_error_code: resultado.codigo,
                next_attempt_at: new Date(now.getTime() + cmpexBackoffMs(attempts)).toISOString(),
              })
              .where("id", "=", row.id)
              .where("state", "=", "pending")
              .execute();
          }
        });
        if (resultado.tipo === "enviado") total.sent++;
        else if (resultado.tipo === "rejeitado") total.rejected++;
        else total.retried++;
      }
    }
    return total;
  }

  private async entregar(
    destino: { url: string; chave: string },
    eventId: string,
    bytes: Buffer,
    sha256: string,
  ): Promise<Entrega> {
    try {
      const res = await this.fetchImpl(destino.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": eventId,
          "X-Pair-Key": destino.chave,
          "X-Content-Sha256": sha256,
        },
        body: new Uint8Array(bytes),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status >= 200 && res.status < 300)
        return { tipo: "enviado", protocolo: await lerProtocolo(res) };
      const codigo = `http_${res.status}`;
      // 401/403: credencial ou par com problema — conserta-se na configuração e a fila volta sozinha.
      if (
        res.status === 401 ||
        res.status === 403 ||
        res.status === 408 ||
        res.status === 429 ||
        res.status >= 500
      ) {
        return { tipo: "repetir", codigo };
      }
      if (res.status >= 300 && res.status < 400) return { tipo: "repetir", codigo: "redirect" };
      return { tipo: "rejeitado", codigo };
    } catch (erro) {
      return {
        tipo: "repetir",
        codigo: erro instanceof Error && erro.name === "TimeoutError" ? "timeout" : "transport",
      };
    }
  }

  /**
   * Retomada explícita de um evento `rejected`/`paused`; os posteriores da mesma oportunidade já
   * esperam como `pending` e seguem em ordem. Quem chama grava a linha de auditoria ANTES (obrigatória).
   */
  async retomar(organizationId: string, outboxId: string): Promise<{ retomados: number } | null> {
    return withTenant(this.db, { organizationId }, async (trx) => {
      const alvo = await trx
        .selectFrom("cmpex_outbox")
        .select(["id", "opportunity_id", "state", "attempts"])
        .where("id", "=", outboxId)
        .executeTakeFirst();
      if (!alvo || !travado(alvo)) return null;
      const r = await trx
        .updateTable("cmpex_outbox")
        .set({
          state: "pending",
          attempts: 0,
          last_error_code: null,
          next_attempt_at: new Date().toISOString(),
        })
        .where("id", "=", alvo.id)
        .execute();
      return { retomados: Number(r[0]?.numUpdatedRows ?? 0) };
    });
  }

  /**
   * Desistência explícita de um envio travado: o aviso sai da fila sem ser entregue e os próximos
   * da mesma venda seguem. Os bytes não mudam; o recibo guarda que foi desistência, o motivo e quem
   * foi. Quem chama grava a linha de auditoria ANTES (obrigatória).
   */
  async desistir(
    organizationId: string,
    outboxId: string,
    motivo: string,
    por: string | null,
  ): Promise<{ desistido: true } | null> {
    return withTenant(this.db, { organizationId }, async (trx) => {
      const alvo = await trx
        .selectFrom("cmpex_outbox")
        .select(["id", "state", "attempts"])
        .where("id", "=", outboxId)
        .forUpdate()
        .executeTakeFirst();
      if (!alvo || !travado(alvo)) return null;
      await trx
        .updateTable("cmpex_outbox")
        .set({
          state: "sent",
          receipt: JSON.stringify({
            status: "discarded",
            motivo,
            por,
            em: new Date().toISOString(),
          }),
        })
        .where("id", "=", alvo.id)
        .execute();
      return { desistido: true as const };
    });
  }
}
