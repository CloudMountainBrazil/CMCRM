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
  /**
   * Fase 6, item 4 (doc 10 §3): correlação de auditoria com log estruturado/tracing.
   * Opcionais e propagados por `set_config(..., true)` (transaction-local, mesmo padrão
   * de `actorUserId`) — ausentes em jobs de sistema/scheduler (varredura de SLA, polling
   * de e-mail/calendário), que não se originam de uma requisição HTTP com `request_id`
   * próprio; `audit_log.request_id`/`trace_id` (migration 0014) gravam `null` nesse caso,
   * mesmo comportamento já estabelecido para `actor_user_id` nulo.
   */
  requestId?: string;
  traceId?: string;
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
    // Fase 6, item 4 (doc 10 §3): GUCs próprias (nunca reaproveitar
    // `app.current_actor_user_id`, mesmo raciocínio do comentário acima) — lidas por
    // `audit_log_capture()`/`audit_log_capture_company_people()` (migration 0014) para
    // gravar `audit_log.request_id`/`trace_id`, tornando uma linha de auditoria
    // rastreável até o log estruturado/trace daquela requisição e vice-versa.
    await sql`select set_config('app.current_request_id', ${context.requestId ?? null}, true)`.execute(
      trx,
    );
    await sql`select set_config('app.current_trace_id', ${context.traceId ?? null}, true)`.execute(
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
 * política.
 *
 * CMCRM-P3-005 (Fase 3, segurança — Alto, mitigado com controle compensatório, não
 * eliminado estruturalmente): existem hoje 5 policies `*_select_scheduler` (não 1) —
 * `organizations` (migration 0005), `integration_connections`/`integration_watches`
 * (0009), `integration_custom_email_connections` (0017),
 * `integration_calendar_connections` (0020) — TODAS sem recorte de coluna: dentro de um
 * bloco `withScheduler()`, `cmcrm_app` pode ler QUALQUER coluna de QUALQUER organização
 * dessas tabelas, incluindo credencial de integração cifrada. Os 9 call sites reais de
 * hoje só selecionam `id`/`organization_id`/chave de lookup (revisão manual linha a
 * linha confirmou isso), mas nada no BANCO impede um `select *` mais largo amanhã — 5
 * dos 9 call sites ficam em rota HTTP, 3 sem `JwtAuthGuard`. Fix estrutural completo
 * (reescrever as 5 policies como views `security_barrier` de coluna restrita) fica
 * registrado como recomendação para a Fase 4/5 na matriz de achados — arriscado demais
 * para aplicar sem uma rodada dedicada de migração+teste de banco. Controle
 * compensatório aplicado nesta fase:
 * `apps/api/test/unit/with-scheduler-allowlist.spec.ts` quebra o CI se qualquer arquivo
 * fora da lista abaixo chamar esta função — mantenha a allowlist do teste (não só este
 * comentário) atualizada a cada novo uso real:
 * `apps/api/src/modules/integrations/integrations-webhook.controller.ts` (2×,
 * webhooks Google Pub/Sub e Microsoft Graph resolvendo tenant antes de existir sessão);
 * `apps/api/src/modules/integrations/calendar-connections/calendar-connections.service.ts`
 * (1×); `apps/api/src/modules/integrations/integrations.service.ts` (2×, callbacks
 * OAuth); `apps/api/src/modules/communications/communications-webhook.controller.ts`
 * (1×, webhook WhatsApp resolvendo `organization_id` a partir de `phone_number_id`);
 * `infra/temporal/src/activities.ts` (3×, `withScheduler()` só para enumerar
 * `organizations.id`, todo acesso a dado de negócio depois disso passa por
 * `withTenant()` por organização — `runSlaSweep`/`runImapPoll`/`runCalendarPoll`);
 * `infra/temporal/src/privacy/retention-sweep.ts` (1×, Fase 1 do doc 14 — enumera as
 * políticas de retenção ligadas via a policy `data_retention_policies_select_scheduler`
 * da migration 0038, e apaga sempre dentro de `withTenant()` por organização).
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
