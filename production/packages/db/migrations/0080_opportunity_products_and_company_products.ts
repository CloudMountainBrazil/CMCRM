import { Kysely, sql } from "kysely";

/**
 * F3 do programa CMCRM (abas "Produtos" da Oportunidade 360 e da Empresa 360, prompt da F3) —
 * DUAS tabelas de vínculo produto↔registro, deliberadamente SEPARADAS (não compartilham
 * schema, mesmo racional de `opportunity_stakeholders` vs `company_people` da F2): são rascunho/
 * pré-proposta informal, reaproveitando o catálogo real (`products`, Fase 8), cada linha com
 * quantidade, preço estimado e observações.
 *
 * `opportunity_products`: vínculo direto produto↔oportunidade, FORA de uma proposta —
 * distinto de `proposal_items` (migration 0010), que é a fotografia congelada de uma Proposta
 * real já criada. Ganha `promoted_proposal_id`/`promoted_at`: quando o vendedor clica "Promover
 * a Proposta" (`OpportunityProductsService.promote`, compõe `ProposalsService.create`, nunca
 * duplica a lógica de cálculo de preço/criação), os itens de rascunho ainda não promovidos
 * migram para uma Proposta real e a linha vira histórico — read-only a partir daí (regra de
 * reconciliação do prompt da F3, mesmo princípio de fonte única de verdade já resolvido para o
 * valor da oportunidade por `value-trail.ts`: depois de promovido, o preço real mora só na
 * Proposta, nunca mais aqui).
 *
 * `company_products`: vínculo direto produto↔empresa — puro registro/histórico de
 * relacionamento (ex.: "esta empresa já teve/usa X"), NUNCA promove a Proposta diretamente
 * (proposta sempre nasce de uma oportunidade, nunca de uma empresa) — por isso não tem colunas
 * de promoção.
 *
 * `product_id` nullable com `on delete set null` (mesmo padrão de `proposal_items.product_id`,
 * migration 0010): um produto removido do catálogo não pode arrastar consigo o rascunho —
 * `estimated_price`/`quantity`/`notes` continuam existindo mesmo com o produto ausente
 * (join com `products` fica nulo, a UI mostra "produto removido do catálogo").
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("opportunity_products")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("product_id", "uuid", (c) => c.references("products.id").onDelete("set null"))
    .addColumn("quantity", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(1))
    .addColumn("estimated_price", sql`numeric(14,2)`, (c) => c.notNull())
    .addColumn("notes", "text")
    .addColumn("promoted_proposal_id", "uuid", (c) =>
      c.references("proposals.id").onDelete("set null"),
    )
    .addColumn("promoted_at", "timestamptz")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("opportunity_products_org_idx")
    .on("opportunity_products")
    .columns(["organization_id"])
    .execute();
  await db.schema
    .createIndex("opportunity_products_opportunity_idx")
    .on("opportunity_products")
    .columns(["opportunity_id"])
    .execute();
  await db.schema
    .createIndex("opportunity_products_promoted_proposal_idx")
    .on("opportunity_products")
    .columns(["promoted_proposal_id"])
    .execute();

  await sql`
    alter table opportunity_products
    add constraint opportunity_products_quantity_positive check (quantity > 0)
  `.execute(db);
  await sql`
    alter table opportunity_products
    add constraint opportunity_products_estimated_price_non_negative check (estimated_price >= 0)
  `.execute(db);

  await sql`
    create trigger opportunity_products_set_updated_at
    before update on opportunity_products
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table opportunity_products enable row level security`.execute(db);
  await sql`alter table opportunity_products force row level security`.execute(db);
  await sql`
    create policy opportunity_products_select on opportunity_products for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_products_insert on opportunity_products for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_products_update on opportunity_products for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_products_delete on opportunity_products for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on opportunity_products to cmcrm_app`.execute(db);

  await db.schema
    .createTable("company_products")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("product_id", "uuid", (c) => c.references("products.id").onDelete("set null"))
    .addColumn("quantity", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(1))
    .addColumn("estimated_price", sql`numeric(14,2)`, (c) => c.notNull())
    .addColumn("notes", "text")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("company_products_org_idx")
    .on("company_products")
    .columns(["organization_id"])
    .execute();
  await db.schema
    .createIndex("company_products_company_idx")
    .on("company_products")
    .columns(["company_id"])
    .execute();

  await sql`
    alter table company_products
    add constraint company_products_quantity_positive check (quantity > 0)
  `.execute(db);
  await sql`
    alter table company_products
    add constraint company_products_estimated_price_non_negative check (estimated_price >= 0)
  `.execute(db);

  await sql`
    create trigger company_products_set_updated_at
    before update on company_products
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table company_products enable row level security`.execute(db);
  await sql`alter table company_products force row level security`.execute(db);
  await sql`
    create policy company_products_select on company_products for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy company_products_insert on company_products for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy company_products_update on company_products for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy company_products_delete on company_products for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on company_products to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("company_products").execute();
  await db.schema.dropTable("opportunity_products").execute();
}
