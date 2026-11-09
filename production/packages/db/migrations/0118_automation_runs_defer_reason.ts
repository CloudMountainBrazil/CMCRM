import { Kysely, sql } from "kysely";

/**
 * Onda 3, ressalva (b) da revisão de segurança sobre `be353a9f`
 * (U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026): `chamar_webhook`/`enviar_email` que
 * estouram o teto por organização por minuto (`ACTION_RUNS_PER_ORG_PER_MINUTE`,
 * `infra/temporal/src/automations/sweep.ts`) NÃO viram `status = 'falhou'` — ficam
 * `'pendente'` (reconsiderados no próximo ciclo do sweep) com o motivo do adiamento aqui,
 * nunca misturado com `error` (que é só para falha real, incrementa `attempts`). Nullable:
 * a imensa maioria dos runs nunca é adiada.
 *
 * APENAS o arquivo desta migration — NÃO aplicada no Postgres de dev (fora do mandato desta
 * sessão), testada e revertível no Postgres de TESTE isolado desta worktree.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("automation_runs").addColumn("defer_reason", "text").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table automation_runs drop column if exists defer_reason`.execute(db);
}
