import { Kysely, sql } from "kysely";

/**
 * Primeira migration de tabela do backend de produção — RLS forçado desde aqui (doc 10 §2
 * item 4, ADR 0002 §4.2). Schema mínimo para a Fase 0 (identity parcial: só autenticação);
 * demais colunas de negócio (users-teams/permissions completos) entram na Fase 1.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("organizations")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("slug", "text", (c) => c.notNull().unique())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createTable("users")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("email", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("role", "text", (c) => c.notNull().defaultTo("member"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("users_org_email_key", ["organization_id", "email"])
    .execute();

  await db.schema
    .createIndex("users_org_idx")
    .on("users")
    .columns(["organization_id", "email"])
    .execute();

  // organizations não tem organization_id (ela É o tenant) — só política de select;
  // criação é operação privilegiada da role migrator (dona da tabela, ignora RLS),
  // nunca da role de aplicação (doc 06 §7.6, ADR 0002 §3.2).
  await sql`alter table organizations enable row level security`.execute(db);
  await sql`alter table organizations force row level security`.execute(db);
  await sql`
    create policy organizations_select on organizations for select
    using (id = current_org_id())
  `.execute(db);

  await sql`alter table users enable row level security`.execute(db);
  await sql`alter table users force row level security`.execute(db);
  await sql`
    create policy users_select on users for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy users_insert on users for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy users_update on users for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy users_delete on users for delete
    using (organization_id = current_org_id())
  `.execute(db);

  await sql`grant select on organizations to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on users to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("users").execute();
  await db.schema.dropTable("organizations").execute();
}
