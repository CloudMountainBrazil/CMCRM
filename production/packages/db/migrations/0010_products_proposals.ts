import { Kysely, sql } from "kysely";

/**
 * Fase 8 (doc 10 §3): `products`/`proposals`/`proposal_items`, cada tabela dona do módulo
 * que a possui (doc 10 §2 item 3 — `products` dona de `products`; `proposals` dona de
 * `proposals`/`proposal_items`). Mesmo esqueleto de RLS/trigger de `updated_at` das
 * migrations 0004-0009 (`f_unaccent`/`set_updated_at` já existem desde a 0004, reaproveitados
 * aqui, não recriados). Todas as 3 tabelas nascem com GRANT completo (select/insert/update/
 * delete) desde a criação — mesmo padrão da migration 0008 (achado 1.1/1.6: só uma tabela
 * EXISTENTE ganhando seu primeiro UPDATE novo precisa de grant revisado, tabela nova não).
 *
 * `products` evolui o fixture `o pacote de dados mockados do Gate E/src/fixtures/products.ts` (code,
 * name, description, category, unit, referencePrice, currency, status, tags) — catálogo real
 * com CRUD completo (doc 10 §3, "catálogo de produtos real"). Unique index em
 * `(organization_id, code)`: catálogo real não deveria ter 2 produtos com o mesmo código
 * dentro da mesma organização — violação vira 400 real no service (`23505` capturado), não
 * uma trava silenciosa.
 *
 * `proposals`/`proposal_items` evoluem `o pacote de dados mockados do Gate E/src/fixtures/
 * proposals.ts` (opportunityId, version, status, value, currency, validUntil, items[]
 * productId/description/quantity/unitPrice/value, conditions, responsibleUserId, sentAt) —
 * simplificado para o que o critério de validação desta fase pede literalmente ("itens do
 * catálogo, quantidade, desconto, valor total calculado"), sem o `history[]` granular do
 * fixture (fora do escopo desta fase, não fabricado). `proposal_items.product_id` usa
 * `on delete set null`, não `restrict`/`cascade`: cada item já carrega uma CÓPIA
 * (`description`/`unit_price`) do produto no momento em que foi adicionado à proposta —
 * apagar um produto do catálogo depois não pode corromper o registro histórico de uma
 * proposta já criada, mesmo racional de "proposta é uma fotografia no tempo" já usado para
 * `latest_proposal_summary` em `opportunities` desde a Fase 3.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- products ----------------------------------------------------------------------------
  await db.schema
    .createTable("products")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("code", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("description", "text")
    .addColumn("category", "text")
    .addColumn("unit", "text", (c) => c.notNull().defaultTo("unidade"))
    .addColumn("reference_price", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    // 'ativo' | 'inativo'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("ativo"))
    .addColumn("tags", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("products_org_status_idx")
    .on("products")
    .columns(["organization_id", "status"])
    .execute();
  await db.schema
    .createIndex("products_org_code_unique_idx")
    .on("products")
    .columns(["organization_id", "code"])
    .unique()
    .execute();
  await sql`
    create trigger products_set_updated_at
    before update on products
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table products enable row level security`.execute(db);
  await sql`alter table products force row level security`.execute(db);
  await sql`create policy products_select on products for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy products_insert on products for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy products_update on products for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy products_delete on products for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on products to cmcrm_app`.execute(db);

  // --- proposals -----------------------------------------------------------------------------
  await db.schema
    .createTable("proposals")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("version", "integer", (c) => c.notNull().defaultTo(1))
    // 'rascunho' | 'enviada' | 'aceita' | 'recusada'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("rascunho"))
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    .addColumn("total_value", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("valid_until", "date")
    .addColumn("conditions", "text")
    .addColumn("responsible_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("sent_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("proposals_org_opportunity_idx")
    .on("proposals")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await sql`
    create trigger proposals_set_updated_at
    before update on proposals
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table proposals enable row level security`.execute(db);
  await sql`alter table proposals force row level security`.execute(db);
  await sql`create policy proposals_select on proposals for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposals_insert on proposals for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposals_update on proposals for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposals_delete on proposals for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on proposals to cmcrm_app`.execute(db);

  // --- proposal_items --------------------------------------------------------------------
  await db.schema
    .createTable("proposal_items")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("proposal_id", "uuid", (c) =>
      c.notNull().references("proposals.id").onDelete("cascade"),
    )
    .addColumn("product_id", "uuid", (c) => c.references("products.id").onDelete("set null"))
    // cópia do nome/descrição do produto no momento em que o item foi adicionado — sobrevive à edição/exclusão do produto no catálogo.
    .addColumn("description", "text", (c) => c.notNull())
    .addColumn("quantity", sql`numeric(12,2)`, (c) => c.notNull().defaultTo(1))
    .addColumn("unit_price", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("discount_percent", sql`numeric(5,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("line_total", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("proposal_items_org_proposal_idx")
    .on("proposal_items")
    .columns(["organization_id", "proposal_id"])
    .execute();
  await sql`alter table proposal_items enable row level security`.execute(db);
  await sql`alter table proposal_items force row level security`.execute(db);
  await sql`create policy proposal_items_select on proposal_items for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposal_items_insert on proposal_items for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposal_items_update on proposal_items for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy proposal_items_delete on proposal_items for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on proposal_items to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("proposal_items").execute();
  await db.schema.dropTable("proposals").execute();
  await db.schema.dropTable("products").execute();
}
