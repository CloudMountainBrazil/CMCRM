import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, M3-1 (19/11/2026) — o login único: transação de login e cache do JWKS.
 * Fontes: CMIaM `docs/01-protocolo-oidc.md` §4 (passo 4) e §9; `docs/04-modelo-de-dados.md` §13.
 *
 * ## `iam_login_tx`
 *
 * A transação de login do `start` até o `callback`, no Postgres (no CMPCP ela fica no Redis). A
 * chave é `SHA-256(state)`: o `state` em claro nunca é gravado. `browser_binding_sha256` é o hash do
 * valor que vai no cookie `__Host-cmiam_tx`, e o `callback` só consome a linha se o cookie bater (a
 * linha sai com `delete ... returning`, então uma segunda tentativa não acha nada). `nonce` e
 * `code_verifier` ficam em claro porque o produto precisa devolvê-los ao CMIaM (PKCE) e conferi-los
 * na prova; a linha vive 10 min e some no consumo. `prompt` é `login` ou nulo.
 *
 * ## `iam_jwks_cache`
 *
 * O JWKS do CMIaM, uma linha por organização, para sobreviver a reinício com o CMIaM fora (doc 01
 * §9). `jwks` guarda só chaves públicas (`{"keys":[...]}`, uma ou duas). Quem grava é o código do
 * `JwksCache` do SDK, que só substitui o cache por resposta do canal fixado e válida.
 *
 * Padrão da 0123: RLS habilitada e forçada, policies por `current_org_id()`. `cmcrm_app` lê e
 * escreve nas duas (o login é público: não há papel de administrador no caminho).
 *
 * Nada muda para quem está em `integration_mode='local'`: as duas tabelas nascem vazias e só o
 * `start` (404 fora de `managed`) e o `callback` as tocam.
 */

async function tenantPolicies(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`alter table ${sql.id(table)} enable row level security`.execute(db);
  await sql`alter table ${sql.id(table)} force row level security`.execute(db);
  await sql`create policy ${sql.id(table + "_select")} on ${sql.id(table)} for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_insert")} on ${sql.id(table)} for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_update")} on ${sql.id(table)} for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_delete")} on ${sql.id(table)} for delete using (organization_id = current_org_id())`.execute(
    db,
  );
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("iam_login_tx")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("state_sha256", "text", (c) => c.notNull())
    .addColumn("nonce", "text", (c) => c.notNull())
    .addColumn("code_verifier", "text", (c) => c.notNull())
    .addColumn("browser_binding_sha256", "text", (c) => c.notNull())
    .addColumn("return_to", "text", (c) => c.notNull().defaultTo("/"))
    .addColumn("prompt", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("expires_at", "timestamptz", (c) => c.notNull())
    .addPrimaryKeyConstraint("iam_login_tx_pkey", ["organization_id", "state_sha256"])
    .addCheckConstraint("iam_login_tx_prompt_check", sql`prompt is null or prompt = 'login'`)
    .addCheckConstraint("iam_login_tx_window_check", sql`expires_at > created_at`)
    .execute();
  await sql`create index iam_login_tx_expires_idx on iam_login_tx (expires_at)`.execute(db);
  await tenantPolicies(db, "iam_login_tx");
  await sql`grant select, insert, delete on iam_login_tx to cmcrm_app`.execute(db);

  await db.schema
    .createTable("iam_jwks_cache")
    .addColumn("organization_id", "uuid", (c) =>
      c.primaryKey().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("jwks", "jsonb", (c) => c.notNull())
    .addColumn("fetched_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await tenantPolicies(db, "iam_jwks_cache");
  await sql`grant select, insert, update on iam_jwks_cache to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("iam_jwks_cache").ifExists().execute();
  await db.schema.dropTable("iam_login_tx").ifExists().execute();
}
