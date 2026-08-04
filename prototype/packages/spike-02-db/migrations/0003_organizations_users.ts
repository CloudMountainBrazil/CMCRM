import { Kysely, sql } from "kysely";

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
    .addColumn("organization_id", "uuid", (c) => c.notNull().references("organizations.id").onDelete("cascade"))
    .addColumn("email", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("role", "text", (c) => c.notNull().defaultTo("member"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("users_org_email_key", ["organization_id", "email"])
    .execute();

  await db.schema.createIndex("users_org_idx").on("users").columns(["organization_id", "email"]).execute();

  // organizations não tem organization_id (ela É o tenant) — visível apenas quando o id
  // bate com o contexto atual. Criação de organização é operação privilegiada (role
  // migrator/onboarding, que é dono da tabela e por isso ignora RLS por padrão do
  // Postgres) — a role de aplicação nunca insere/atualiza/apaga organizations
  // (doc 06 §7.6: "service account sem confiar em tenant recebido do body").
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
