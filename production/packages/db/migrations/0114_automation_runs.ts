import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Outbox do motor de
 * automação: `enqueueAutomationRuns` (apps/api/.../automation-enqueue.ts) grava aqui
 * 'pendente' NA MESMA transação do chamador (o gancho de disparo, onda 3) — nunca abre a
 * própria. O sweep do Temporal (`infra/temporal/src/automations/sweep.ts`) é quem lê
 * 'pendente' e executa a ação.
 *
 * `idempotency_key` UNIQUE (pedido explícito do contrato) é o que torna
 * `enqueueAutomationRuns` seguro para ser chamado 2x com o mesmo disparo (ex. handler HTTP
 * reexecutado por retry de rede) — o `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING`
 * faz a segunda chamada virar no-op, nunca um segundo run. A chave é montada por quem
 * enfileira a partir de (ruleId, entityId, triggerType, triggerField, dedupeToken) — nunca
 * gerada aqui.
 *
 * Diferente de `sla_events` (só select/insert, ledger imutável): este é filtro de trabalho,
 * não só auditoria — por isso tem política de UPDATE (status pendente → executando →
 * concluido/falhou), nunca DELETE (uma automação que falhou fica visível para o admin
 * investigar, não desaparece).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("automation_runs")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("rule_id", "uuid", (c) =>
      c.notNull().references("automation_rules.id").onDelete("cascade"),
    )
    .addColumn("entity_type", "text", (c) => c.notNull())
    .addColumn("entity_id", "uuid", (c) => c.notNull())
    .addColumn("trigger_event", "text", (c) => c.notNull())
    .addColumn("idempotency_key", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("result", "jsonb")
    .addColumn("error", "text")
    .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("started_at", "timestamptz")
    .addColumn("finished_at", "timestamptz")
    .execute();

  await sql`
    alter table automation_runs add constraint automation_runs_status_ck
    check (status in ('pendente', 'executando', 'concluido', 'falhou'))
  `.execute(db);

  await sql`
    create unique index automation_runs_idempotency_key_uidx
    on automation_runs (idempotency_key)
  `.execute(db);
  // Alvo real do sweep/outbox: "pendente desta organização, mais antigo primeiro".
  await sql`
    create index automation_runs_org_status_created_idx
    on automation_runs (organization_id, status, created_at)
  `.execute(db);
  await sql`
    create index automation_runs_rule_idx
    on automation_runs (rule_id)
  `.execute(db);

  await sql`alter table automation_runs enable row level security`.execute(db);
  await sql`alter table automation_runs force row level security`.execute(db);
  await sql`
    create policy automation_runs_select on automation_runs for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy automation_runs_insert on automation_runs for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy automation_runs_update on automation_runs for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update on automation_runs to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists automation_runs`.execute(db);
}
