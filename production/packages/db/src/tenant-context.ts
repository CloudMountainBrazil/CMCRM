import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";

export interface TenantContext {
  organizationId: string;
  /** Ausente em jobs de sistema — audit_log grava actor_user_id nulo nesse caso. */
  userId?: string;
  /**
   * Fase 11 (doc 10 §3): `users.id` real (Postgres), resolvido por `JwtAuthGuard` a partir do
   * e-mail do claim — distinto de `userId` acima (que continua sendo o `sub` do Keycloak,
   * não mude esse significado, é usado em outros pontos do código que esperam o sub).
   * Ausente quando o e-mail do token não bate com nenhum `users.id` da organização (edge
   * case raro) ou em jobs de sistema. É este campo, não `userId`, que popula
   * `audit_log.actor_user_id` via `audit_log_capture()` (migration 0013).
   */
  actorUserId?: string;
}

/**
 * Padrão provado no Gate E, Spike 2 (ADR 0002 §3.2/§3.3) — copiado tal qual, não
 * reinventado (doc 10 §2 item 4). `set_config(..., true)` é transaction-local: ao fim da
 * transação o Postgres descarta a config, então a conexão física volta "limpa" ao pool
 * mesmo sob reuso agressivo de conexão (`pg.Pool`). A variante `false` (nível de sessão)
 * vaza tenant entre requisições que reusam a mesma conexão — não usar.
 */
export async function withTenant<T>(
  db: Kysely<Database>,
  context: TenantContext,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.current_org_id', ${context.organizationId}, true)`.execute(
      trx,
    );
    await sql`select set_config('app.current_user_id', ${context.userId ?? null}, true)`.execute(
      trx,
    );
    // Fase 11 (doc 10 §3): GUC separada para `audit_log_capture()` (migration 0013) — nunca
    // reaproveitar `app.current_user_id` acima para isso (esse carrega o sub do Keycloak, um
    // espaço de UUID diferente de `users.id`, a FK real de `audit_log.actor_user_id`).
    await sql`select set_config('app.current_actor_user_id', ${context.actorUserId ?? null}, true)`.execute(
      trx,
    );
    return fn(trx);
  });
}

/**
 * Fase 3 (doc 10 §3): primeiro job de sistema que precisa enumerar organizações
 * ATRAVÉS de tenants (varredura de SLA/reatribuição de lead parado via Temporal,
 * ADR 0003) — `withTenant()` não serve aqui de propósito (não há UM tenant, é a
 * varredura que decide quais tenants têm oportunidade parada). `organizations`
 * também tem `force row level security` (migration 0002); em vez de um role Postgres
 * novo com BYPASSRLS (superfície de privilégio maior, mesmo risco que motivou o pool
 * `cmcrm_bootstrap` dedicado só a INSERT na Fase 1), reusa o MESMO idioma de GUC
 * transaction-local já provado (`app.current_org_id`) com uma segunda política
 * permissiva só de leitura (`organizations_select_scheduler`, migration 0005) —
 * `cmcrm_app` já tem `grant select` em `organizations` desde a Fase 1, só faltava a
 * política. Uso conhecido (2, Fase 5 em diante — mantenha esta lista atualizada a cada
 * novo uso): (1) a activity de varredura de SLA (Fase 3); (2) o webhook do WhatsApp
 * (`communications-webhook.controller.ts`, Fase 5), que resolve `organization_id` a
 * partir de `phone_number_id` ANTES de existir sessão/tenant — mesmo select mínimo,
 * sem escrita, sem alargar RLS.
 */
export async function withScheduler<T>(
  db: Kysely<Database>,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.is_scheduler', 'true', true)`.execute(trx);
    return fn(trx);
  });
}
