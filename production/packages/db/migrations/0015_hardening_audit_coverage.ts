import { Kysely, sql } from "kysely";

/**
 * Fase 14 (doc 10 §3): Hardening e release. Revisão de segurança desta fase encontrou 5
 * tabelas de negócio com INSERT/UPDATE/DELETE real em produção (Fases 5/7/10) que ficaram
 * fora do trigger genérico de auditoria criado na migration 0013 (Fase 11) — 0013 só cobriu
 * as tabelas existentes até a Fase 9 (`GENERIC_AUDIT_TABLES`) mais `teams`/`users`; nenhuma
 * fase seguinte (10, 12) voltou para estender a lista. `ai_runs` fica de fora de propósito
 * (trilha de execução de agente já é o próprio ledger, comentário original da 0013) — as 5
 * abaixo não têm esse mesmo motivo de exclusão, são apenas estado mutável sem auditoria:
 * `integration_connections`/`integration_watches` (credenciais/estado de sincronização OAuth,
 * Fase 7), `ai_agent_settings`/`ai_knowledge_entries`/`ai_memory_entries` (configuração e
 * base de conhecimento de agente de IA, Fase 10 — relevante depois do achado Médio de prompt
 * injection da própria Fase 10: alteração na base de conhecimento agora fica rastreável).
 *
 * `pipelines`/`stages`/`communication_messages` foram avaliadas e NÃO entram: auditadas as
 * chamadas reais do service layer, as três só têm INSERT (pipeline/stage padrão criado uma
 * única vez no bootstrap do tenant; mensagem de comunicação é append-only por natureza) —
 * nunca UPDATE/DELETE em código algum, então não há mutação para auditar.
 */

const NEW_AUDIT_TABLES = [
  "integration_connections",
  "integration_watches",
  "ai_agent_settings",
  "ai_knowledge_entries",
  "ai_memory_entries",
] as const;

function auditTriggerName(table: string): string {
  return `audit_${table}`;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of NEW_AUDIT_TABLES) {
    await sql`
      create trigger ${sql.raw(auditTriggerName(table))} after insert or update or delete on ${sql.raw(table)}
      for each row execute function audit_log_capture()
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of NEW_AUDIT_TABLES) {
    await sql`drop trigger if exists ${sql.raw(auditTriggerName(table))} on ${sql.raw(table)}`.execute(
      db,
    );
  }
}
