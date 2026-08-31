import { sql, type Kysely } from "kysely";

/**
 * F3 do programa "a autenticação volta para dentro de cada produto" (doc 17 do CMSaaS,
 * 01/09/2026) — a política de senha vira dado da ORGANIZAÇÃO, editável em Administração ›
 * Usuários, com a mesma semântica que PreSales e CMSaaS aplicam.
 *
 * O QUE ESTA FASE FAZ NO CMCRM, E O QUE ELA DELIBERADAMENTE NÃO FAZ:
 *
 * A autenticação deste produto ainda é do Keycloak — a substituição dela é a F4. Então aqui
 * entram o MODELO e a TELA da política, e a única senha que o CMCRM gera hoje (a temporária do
 * convite, `UsersTeamsService.inviteUser`) passa a ser montada segundo ela. Troca de senha,
 * histórico de reuso e vencimento continuam acontecendo no realm até a F4 — por isso NÃO existe
 * `password_history` nem `password_changed_at` nesta migration: seriam tabela e coluna vazias,
 * guardando nada, até a fase que as usa. Os CAMPOS da política, porém, já existem todos, porque a
 * decisão do administrador precisa sobreviver à F4 sem ele ter de reconfigurar.
 *
 * UMA LINHA POR ORGANIZAÇÃO (unique em organization_id), com RLS forçada e as quatro policies do
 * padrão desta base (migration 0038): a política de uma organização não é legível nem editável de
 * outra. LINHA AUSENTE NÃO É ERRO — significa padrão de fábrica (12 caracteres, número,
 * caractere especial, histórico 5, sem validade), definido em `POLITICA_PADRAO`. Semear a linha
 * aqui criaria uma segunda definição desse padrão, livre para divergir da primeira.
 *
 * Os CHECKs repetem os limites de `LIMITES_DA_POLITICA` (8..128, 0..24, 0..3650). O piso de 8 no
 * comprimento existe para que a tela não possa desfazer a decisão do dono de sair dos 8
 * caracteres de antes da Fase 13; o teto de 24 no histórico existe porque cada entrada de
 * histórico é material de senha guardado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("password_policies")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("comprimento_minimo", "integer", (c) => c.notNull().defaultTo(12))
    .addColumn("exigir_maiuscula", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("exigir_minuscula", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("exigir_numero", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("exigir_especial", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("historico_de_reuso", "integer", (c) => c.notNull().defaultTo(5))
    .addColumn("validade_em_dias", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("updated_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("password_policies_organization_id_key", ["organization_id"])
    .execute();

  await sql`alter table password_policies add constraint password_policies_comprimento_check check (comprimento_minimo >= 8 and comprimento_minimo <= 128)`.execute(
    db,
  );
  await sql`alter table password_policies add constraint password_policies_historico_check check (historico_de_reuso >= 0 and historico_de_reuso <= 24)`.execute(
    db,
  );
  await sql`alter table password_policies add constraint password_policies_validade_check check (validade_em_dias >= 0 and validade_em_dias <= 3650)`.execute(
    db,
  );

  await sql`alter table password_policies enable row level security`.execute(db);
  await sql`alter table password_policies force row level security`.execute(db);
  await sql`create policy password_policies_select on password_policies for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_policies_insert on password_policies for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_policies_update on password_policies for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_policies_delete on password_policies for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on password_policies to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("password_policies").ifExists().execute();
}
