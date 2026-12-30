import { sql, type Kysely } from "kysely";
import type { Database } from "./types.js";

/**
 * Orçamento de IA pelo CICLO DE COBRANÇA do CMSaaS (contrato f4-cmcrm-r6f, decisão do dono:
 * custo de IA passa pelo CMSaaS, então o período do orçamento é o da fatura — 10 a 10 — e não o
 * mês-calendário).
 *
 * Antes, `organizations.ai_current_month_usage_usd` (o acumulador que BLOQUEIA a execução)
 * somava o mês civil UTC enquanto o cartão e o faturado mostravam o ciclo: o mesmo gasto
 * aparecia como 0,941 numa tela e 0,5695 na outra, e o bloqueio zerava no dia errado.
 *
 * **A chave do período** (`ai_current_month_key`, coluna que já existia — sem migration):
 *  - ciclo conhecido → `AAAA-MM-DD` da data de início do ciclo (ex.: `2026-10-10`);
 *  - sem ciclo (instalação que ainda não recebeu heartbeat) → `AAAA-MM`, mês civil UTC, que é
 *    o comportamento anterior e o fallback declarado. As duas formas nunca colidem.
 * O nome da coluna ficou (renomear exigiria migration), mas ela guarda "a chave do período".
 *
 * **Virada de período**: a chave do acumulador difere da vigente → o acumulador NÃO vai a zero
 * às cegas; ele é refeito a partir do ledger (`ai_runs.cost_usd` com `started_at >= início do
 * período`). Numa virada real isso dá ~0 (as execuções do ciclo anterior não contam); na
 * migração do mês civil para o ciclo, recupera o que o ciclo já gastou em vez de perdê-lo.
 *
 * **Projeção da virada**: o heartbeat chega a cada ~30 min. Passado `next_due_date`, o período
 * vigente é projetado mês a mês a partir dele, para o acumulador não ficar até 30 min no ciclo
 * velho. Quando o heartbeat seguinte traz o `cycle_start` real, a chave coincide e nada muda.
 */

export type BudgetPeriodSource = "ciclo" | "mes-civil";

export interface BudgetPeriod {
  /** `AAAA-MM-DD` (ciclo) ou `AAAA-MM` (mês civil). */
  key: string;
  start: Date;
  /** Início do período imediatamente anterior — base do delta de consumo do cartão. */
  previousStart: Date;
  source: BudgetPeriodSource;
}

/** O que importa de `platform_installation_status.ia_kb_billing` (forma real do heartbeat). */
export interface BillingCycleInput {
  cycle_start?: unknown;
  next_due_date?: unknown;
  cycle_billed_cost_usd?: unknown;
}

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t);
}

/** Soma `n` meses em UTC preservando o dia-âncora (31 → fim do mês curto, sem derivar). */
function addMonthsUtc(anchor: Date, n: number): Date {
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth() + n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      y,
      m,
      Math.min(anchor.getUTCDate(), lastDay),
      anchor.getUTCHours(),
      anchor.getUTCMinutes(),
      anchor.getUTCSeconds(),
      anchor.getUTCMilliseconds(),
    ),
  );
}

export function resolveBudgetPeriod(
  cycle: BillingCycleInput | null | undefined,
  now: Date,
): BudgetPeriod {
  const cycleStart = parseInstant(cycle?.cycle_start);
  if (!cycleStart) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { key: start.toISOString().slice(0, 7), start, previousStart, source: "mes-civil" };
  }
  const due = parseInstant(cycle?.next_due_date);
  const anchor = due && due > cycleStart && now >= due ? due : cycleStart;
  let k = 0;
  // Teto de 36 passos: um heartbeat parado por anos não pode virar laço longo.
  while (k < 36 && addMonthsUtc(anchor, k + 1) <= now) k += 1;
  const start = addMonthsUtc(anchor, k);
  return {
    key: start.toISOString().slice(0, 10),
    start,
    previousStart: addMonthsUtc(anchor, k - 1),
    source: "ciclo",
  };
}

/**
 * Regra do heartbeat sobre o acumulador (`cycle_billed_cost_usd` é a verdade do CMSaaS):
 *  - faturado >= acumulador → sobe para o faturado (corrige para CIMA sempre);
 *  - faturado < acumulador → só desce se NÃO houve execução posterior ao instante do faturado
 *    (`runAfterBilledInstant = false`); com execução posterior, o acumulador mantém — a chamada
 *    pode ainda não estar refletida no faturado e baixar a perderia.
 */
export function reconcileWithBilled(args: {
  current: number;
  billed: number;
  runAfterBilledInstant: boolean;
}): number {
  const { current, billed, runAfterBilledInstant } = args;
  if (!Number.isFinite(billed) || billed < 0) return current;
  if (billed >= current) return billed;
  return runAfterBilledInstant ? current : billed;
}

function asCycle(raw: unknown): BillingCycleInput | null {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw !== null && typeof raw === "object" ? (raw as BillingCycleInput) : null;
}

/** Período vigente, lido do último heartbeat persistido (singleton, sem RLS de tenant). */
export async function readBudgetPeriod(
  ex: Kysely<Database>,
  now: Date = new Date(),
): Promise<BudgetPeriod> {
  const row = await ex
    .selectFrom("platform_installation_status")
    .select("ia_kb_billing")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  return resolveBudgetPeriod(asCycle(row?.ia_kb_billing), now);
}

async function sumRunsSince(
  ex: Kysely<Database>,
  organizationId: string,
  since: Date,
): Promise<number> {
  const row = await ex
    .selectFrom("ai_runs")
    .select(sql<number>`coalesce(sum(cost_usd), 0)::float8`.as("costUsd"))
    .where("organization_id", "=", organizationId)
    .where("started_at", ">=", since)
    .executeTakeFirst();
  return Number(row?.costUsd ?? 0);
}

export interface BudgetUsage {
  usageUsd: number;
  period: BudgetPeriod;
  /** A chave gravada difere da vigente: o valor veio do ledger e ainda não foi persistido. */
  stale: boolean;
}

/** Leitura sem efeito colateral: o consumo do período vigente (refeito do ledger se a chave virou). */
export async function peekBudgetUsage(
  ex: Kysely<Database>,
  organizationId: string,
  now: Date = new Date(),
): Promise<BudgetUsage> {
  const org = await ex
    .selectFrom("organizations")
    .select(["ai_current_month_usage_usd as usage", "ai_current_month_key as key"])
    .where("id", "=", organizationId)
    .executeTakeFirstOrThrow();
  const period = await readBudgetPeriod(ex, now);
  if (org.key === period.key) return { usageUsd: Number(org.usage), period, stale: false };
  return { usageUsd: await sumRunsSince(ex, organizationId, period.start), period, stale: true };
}

/** Consumo do período vigente, persistindo a virada quando a chave mudou. Chamar em contexto de tenant. */
export async function currentBudgetUsage(
  ex: Kysely<Database>,
  organizationId: string,
  now: Date = new Date(),
): Promise<BudgetUsage & { rolled: boolean }> {
  const peek = await peekBudgetUsage(ex, organizationId, now);
  if (peek.stale) {
    await ex
      .updateTable("organizations")
      .set({
        ai_current_month_usage_usd: peek.usageUsd.toFixed(6),
        ai_current_month_key: peek.period.key,
      })
      .where("id", "=", organizationId)
      .execute();
  }
  return { ...peek, rolled: peek.stale };
}

/**
 * Incremento em tempo real (`billed_cost_usd` de cada execução). Se a chamada é a primeira do
 * período novo, o acumulador é refeito do ledger — que já contém a execução recém-gravada — e
 * NÃO soma de novo (mesma classe de defeito da contagem dupla de INT-008). Chamar em contexto
 * de tenant, depois de gravar a execução em `ai_runs`.
 */
export async function addBudgetUsage(
  ex: Kysely<Database>,
  organizationId: string,
  costUsd: number,
  now: Date = new Date(),
): Promise<void> {
  if (Number.isNaN(costUsd) || costUsd <= 0) return;
  const { rolled } = await currentBudgetUsage(ex, organizationId, now);
  if (rolled) return;
  await ex
    .updateTable("organizations")
    .set({ ai_current_month_usage_usd: sql`ai_current_month_usage_usd + ${costUsd}` })
    .where("id", "=", organizationId)
    .execute();
}

/** Houve execução que o faturado de `billedAt` pode ainda não refletir? (iniciada/terminada depois, ou em curso) */
async function hasRunAfter(
  ex: Kysely<Database>,
  organizationId: string,
  period: BudgetPeriod,
  instant: Date,
) {
  const row = await ex
    .selectFrom("ai_runs")
    .select("id")
    .where("organization_id", "=", organizationId)
    .where("started_at", ">=", period.start)
    .where((eb) =>
      eb.or([
        eb(sql<Date>`coalesce(finished_at, started_at)`, ">", instant),
        eb("status", "=", "em_execucao"),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  if (row !== undefined) return true;
  // A liquidação da reserva soma o gasto ANTES de a execução ser gravada em `ai_runs`.
  const reserva = await ex
    .selectFrom("ai_budget_reservations")
    .select("id")
    .where("organization_id", "=", organizationId)
    .where("period_key", "=", period.key)
    .where("status", "!=", "cancelada")
    .where("updated_at", ">", instant)
    .limit(1)
    .executeTakeFirst();
  return reserva !== undefined;
}

export interface HeartbeatReconcileResult {
  applied: boolean;
  reason: "ok" | "sem-faturado" | "ciclo-divergente";
  before?: number;
  after?: number;
}

/**
 * Aplica o faturado do heartbeat ao acumulador de UMA organização (ver `reconcileWithBilled`).
 * `sentAt` é o instante ANTES do envio do heartbeat: tudo que terminou depois dele pode não
 * estar no faturado. Só aplica quando o `cycle_start` do heartbeat é o do período vigente
 * (heartbeat de um ciclo que já virou na projeção não corrige o ciclo novo).
 */
export async function reconcileBudgetWithHeartbeat(
  ex: Kysely<Database>,
  organizationId: string,
  rawCycle: unknown,
  sentAt: Date,
  now: Date = new Date(),
  /**
   * IAcache (D17): gasto feito direto no provedor (`ai_runs.origin = 'offline'`) que o CMSaaS
   * AINDA NÃO conhece (pendente no outbox). Não está no faturado do heartbeat, e sem somá-lo aqui
   * a reconciliação "para baixo" apagaria justamente o consumo que mais precisa aparecer.
   */
  offlineNaoEnviadoUsd: number = 0,
): Promise<HeartbeatReconcileResult> {
  const cycle = asCycle(rawCycle);
  const billedCru =
    cycle?.cycle_billed_cost_usd == null ? Number.NaN : Number(cycle.cycle_billed_cost_usd);
  if (!Number.isFinite(billedCru)) return { applied: false, reason: "sem-faturado" };
  const billed =
    billedCru +
    (Number.isFinite(offlineNaoEnviadoUsd) && offlineNaoEnviadoUsd > 0 ? offlineNaoEnviadoUsd : 0);
  const heartbeatStart = parseInstant(cycle?.cycle_start);
  const period = resolveBudgetPeriod(cycle, now);
  if (
    !heartbeatStart ||
    period.source !== "ciclo" ||
    heartbeatStart.toISOString().slice(0, 10) !== period.key
  ) {
    return { applied: false, reason: "ciclo-divergente" };
  }
  const { usageUsd: before } = await currentBudgetUsage(ex, organizationId, now);
  const after = reconcileWithBilled({
    current: before,
    billed,
    runAfterBilledInstant: await hasRunAfter(ex, organizationId, period, sentAt),
  });
  if (after !== before) {
    await ex
      .updateTable("organizations")
      .set({ ai_current_month_usage_usd: after.toFixed(6) })
      .where("id", "=", organizationId)
      .execute();
  }
  return { applied: after !== before, reason: "ok", before, after };
}
