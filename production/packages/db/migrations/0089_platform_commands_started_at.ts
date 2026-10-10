import { type Kysely } from "kysely";

/**
 * Contrato 1 de 2 da idempotência de comando por `cmsaas_command_id` (ordem do dono,
 * 10/10/2026). `cmsaas_command_id` já é `unique` desde a 0070 — a unicidade por id do CMSaaS já
 * existe. O que falta é distinguir, dentro do desfecho `em_execucao`, "morreu no meio da
 * execução" de "está executando agora": sem um carimbo de quando a execução começou, um comando
 * que trava para sempre em `em_execucao` bloqueia reexecução pelo resto da vida da instalação.
 *
 * `started_at` é gravado quando a execução começa, não quando o comando chega (`received_at`
 * já cobre isso). A regra de retomada — id que reaparece em `em_execucao` com `started_at`
 * velho EXECUTA DE NOVO — é o contrato 2, que depende desta coluna existir; aqui só a coluna.
 *
 * Nullable: as linhas já gravadas em `em_execucao` antes desta migration não têm carimbo, e não
 * há valor correto para inventar para elas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("platform_commands").addColumn("started_at", "timestamptz").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("platform_commands").dropColumn("started_at").execute();
}
