import { Kysely, sql } from "kysely";

/**
 * Defeito confirmado 22/10/2026 (ver /tmp/analise-20261022-CMCRM.md): `hardware_samples_hourly`
 * guarda MÉDIA de N amostras por hora, não uma amostra — grandeza contínua, igual
 * `cpu_load_percent` (já `double precision` desde a migration 0085). Os outros 4 campos
 * ficaram `integer` por cópia da bruta (`hardware_samples`, onde 1 amostra/minuto em MB É
 * inteiro de verdade) e quebram todo insert de `mediaDeHardware()` (activities.ts) cujo
 * resultado não é número redondo — `invalid input syntax for type integer: "2265.67"`, 1285x
 * nos logs do Postgres desde 25/09/2026, bloqueando o rollup inteiro a cada execução.
 *
 * Tabela vazia para o período afetado (nenhum bucket > 7 dias foi gravado desde 18/09 — é
 * exatamente o buraco): `alterColumn` sem dado a converter.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("memory_used_mb", (c) => c.setDataType("double precision"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("total_memory_mb", (c) => c.setDataType("double precision"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("disk_used_mb", (c) => c.setDataType("double precision"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("disk_total_mb", (c) => c.setDataType("double precision"))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`update hardware_samples_hourly set memory_used_mb = round(memory_used_mb)`.execute(db);
  await sql`update hardware_samples_hourly set total_memory_mb = round(total_memory_mb)`.execute(
    db,
  );
  await sql`update hardware_samples_hourly set disk_used_mb = round(disk_used_mb)`.execute(db);
  await sql`update hardware_samples_hourly set disk_total_mb = round(disk_total_mb)`.execute(db);
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("memory_used_mb", (c) => c.setDataType("integer"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("total_memory_mb", (c) => c.setDataType("integer"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("disk_used_mb", (c) => c.setDataType("integer"))
    .execute();
  await db.schema
    .alterTable("hardware_samples_hourly")
    .alterColumn("disk_total_mb", (c) => c.setDataType("integer"))
    .execute();
}
