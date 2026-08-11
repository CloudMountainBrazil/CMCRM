import { Kysely, sql } from "kysely";

/**
 * Fase 18 (doc 12 §3), Grupo 2 "Metas e forecast" — conceito de meta de vendas (quota)
 * criado do zero: nenhuma tabela suportava isso antes desta migration (confirmado antes de
 * começar a fase). Decisões reais tomadas com o proprietário do produto ao dimensionar esta
 * fase: alvo é vendedor OU equipe (nunca os dois na mesma meta — `sales_targets_target_ck`
 * garante exclusividade a nível de banco, não só de aplicação); período livre (data
 * início/fim escolhida por quem cadastra, não um enum fixo mensal/trimestral); só
 * `org_admin`/`executivo-comercial` cadastram (`SalesTargetWriteGuard`), `gestor-comercial`
 * só visualiza as metas do próprio time.
 *
 * Reaproveita `audit_log_capture()` (migration 0013), nenhuma função nova criada. Sem
 * `UPDATE` exposto nesta fase (só criar/listar/remover) — `updated_at` fica só por
 * consistência de schema com as demais tabelas, sem trigger de auto-atualização (nada a
 * disparar sem caminho de escrita real).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("sales_targets")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.references("users.id").onDelete("cascade"))
    .addColumn("team_id", "uuid", (c) => c.references("teams.id").onDelete("cascade"))
    .addColumn("period_start", "date", (c) => c.notNull())
    .addColumn("period_end", "date", (c) => c.notNull())
    .addColumn("amount", sql`numeric(14,2)`, (c) => c.notNull())
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      "sales_targets_target_ck",
      sql`(user_id is not null and team_id is null) or (user_id is null and team_id is not null)`,
    )
    .addCheckConstraint("sales_targets_period_ck", sql`period_end >= period_start`)
    .execute();

  await db.schema
    .createIndex("sales_targets_org_period_idx")
    .on("sales_targets")
    .columns(["organization_id", "period_start"])
    .execute();
  await db.schema
    .createIndex("sales_targets_org_user_idx")
    .on("sales_targets")
    .columns(["organization_id", "user_id"])
    .execute();
  await db.schema
    .createIndex("sales_targets_org_team_idx")
    .on("sales_targets")
    .columns(["organization_id", "team_id"])
    .execute();

  await sql`alter table sales_targets enable row level security`.execute(db);
  await sql`alter table sales_targets force row level security`.execute(db);
  await sql`create policy sales_targets_select on sales_targets for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy sales_targets_insert on sales_targets for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy sales_targets_delete on sales_targets for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on sales_targets to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_sales_targets after insert or update or delete on sales_targets
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("sales_targets").execute();
}
