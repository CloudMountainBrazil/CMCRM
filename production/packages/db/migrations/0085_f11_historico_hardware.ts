import { Kysely, sql } from "kysely";

/**
 * F11 (01/09/2026) - historico persistente de hardware/servicos DESTE processo (CPU, memoria,
 * disco, saude dos servicos internos), para o card "Saude do Sistema" da Administracao e o popup
 * de periodo/granularidade. Mesmo programa ja implantado no Presales e no CMSaaS (fleet-manager
 * PR #79) - ver ali para o desenho original.
 *
 * SEM organization_id e SEM RLS, mesma decisao e mesmo motivo de `platform_installation_status`
 * (migration 0014): o dado nao e de um tenant, e da INSTALACAO inteira - e o CMCRM, ao contrario
 * do CMSaaS, so tem UMA instalacao por deploy (nao ha "lista de instalacoes" dentro do proprio
 * CMCRM), entao nem a ressalva de "manter a leitura mais recente por instalacao" do rollup do
 * CMSaaS se aplica aqui: e uma unica serie continua.
 *
 * Escrita pela Activity do Temporal (`runHardwareSample`/`runHardwareRollup`,
 * infra/temporal/src/activities.ts) via APP_DATABASE_URL (mesmo pool de cmcrm_app, sem GUC de
 * tenant/scheduler - nao ha RLS aqui para satisfazer, mesma nota da migration 0014). Leitura via
 * `GET /system-health/hardware` (apps/api), guardada por OrgAdminGuard.
 *
 * `hardware_samples`: uma linha por minuto, retida 7 dias. `hardware_samples_hourly`: agregado
 * pelo rollup horario quando uma amostra bruta passa dos 7 dias (media dos numericos, PIOR status
 * de cada servico - categorico nao tira media) - a bruta e apagada depois de agregada.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("hardware_samples")
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("measured_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("cpu_load_percent", "double precision")
    .addColumn("memory_used_mb", "integer")
    .addColumn("total_memory_mb", "integer")
    .addColumn("disk_used_mb", "integer")
    .addColumn("disk_total_mb", "integer")
    .addColumn("services", "jsonb", (c) => c.notNull())
    .execute();

  await sql`create index hardware_samples_measured_at_idx on hardware_samples (measured_at)`.execute(
    db,
  );

  await db.schema
    .createTable("hardware_samples_hourly")
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("bucket_start", "timestamptz", (c) => c.notNull())
    .addColumn("cpu_load_percent", "double precision")
    .addColumn("memory_used_mb", "integer")
    .addColumn("total_memory_mb", "integer")
    .addColumn("disk_used_mb", "integer")
    .addColumn("disk_total_mb", "integer")
    .addColumn("services_summary", "jsonb", (c) => c.notNull())
    .addColumn("sample_count", "integer", (c) => c.notNull())
    .execute();

  await sql`create unique index hardware_samples_hourly_bucket_start_key on hardware_samples_hourly (bucket_start)`.execute(
    db,
  );

  await sql`grant select, insert, update, delete on hardware_samples to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on hardware_samples_hourly to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("hardware_samples_hourly").execute();
  await db.schema.dropTable("hardware_samples").execute();
}
