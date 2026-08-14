import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — **correção de um bug real que quebrou o
 * bootstrap de organização**, encontrado ao rodar o e2e desta fase.
 *
 * O sintoma: `POST /organizations/bootstrap` respondendo **500** para qualquer organização nova.
 *
 * A causa: `insertApprovalTierSeeds`/`insertTaxonomySeeds` (Fase 3) rodam dentro da transação de
 * bootstrap, que usa o pool da role **`cmcrm_bootstrap`** — a role restrita que só existe para
 * criar a primeira organização, quando ainda não há sessão nem `current_org_id()` para o RLS
 * normal usar. As migrations 0042 e 0043 concederam privilégios apenas a `cmcrm_app` e criaram
 * policies filtrando por `current_org_id()`. Resultado: a role de bootstrap não tinha nem o GRANT
 * nem uma policy que a deixasse inserir, e a transação inteira abortava.
 *
 * A migration 0036 já havia resolvido exatamente este problema para `permission_profiles` (policy
 * `permission_profiles_bootstrap_insert` + GRANT de INSERT). Esta migration aplica o mesmo padrão
 * às três tabelas de configuração que o bootstrap passou a semear.
 *
 * ⚠ **Por que a policy é `with check (true)`**: durante o bootstrap a organização está sendo criada
 * na mesma transação e `app.current_org_id` ainda não foi definida — uma policy que filtrasse por
 * `current_org_id()` recusaria a própria inserção que a cria. O escopo é limitado por outros dois
 * meios, não pela policy: a role só tem **INSERT** (nunca SELECT, UPDATE ou DELETE, então não lê
 * nem altera dado de ninguém) e o pool `cmcrm_bootstrap` é usado exclusivamente pelo método
 * `bootstrap()` de `OrganizationsService`. É a mesma postura já auditada e aceita para
 * `permission_profiles` na Fase 1.
 *
 * ⚠ Não concede `organization_holidays` nem `notification_templates`: o bootstrap não semeia
 * nenhuma das duas (feriados são cadastrados pelo admin; template ausente significa "usa o texto
 * padrão do código"). Conceder privilégio que ninguém usa é aumentar superfície sem motivo.
 */
const TABLES = ["approval_tiers", "taxonomy_terms", "integration_settings"] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    const policy = `${table}_bootstrap_insert`;
    await sql`
      create policy ${sql.raw(policy)} on ${sql.raw(table)}
        for insert to cmcrm_bootstrap with check (true)
    `.execute(db);
    await sql`grant insert on ${sql.raw(table)} to cmcrm_bootstrap`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    const policy = `${table}_bootstrap_insert`;
    await sql`revoke insert on ${sql.raw(table)} from cmcrm_bootstrap`.execute(db);
    await sql`drop policy if exists ${sql.raw(policy)} on ${sql.raw(table)}`.execute(db);
  }
}
