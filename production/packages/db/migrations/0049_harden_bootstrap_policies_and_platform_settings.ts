import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14) — **endurecimento vindo da revisão de segurança da própria
 * fase** (dois achados Baixos, corrigidos aqui).
 *
 * ### 1. As policies de bootstrap não precisavam ser `with check (true)`
 * As migrations 0047/0048 criaram policies permissivas para a role restrita `cmcrm_bootstrap`,
 * justificadas com "durante o bootstrap `app.current_org_id` ainda não foi definida". **Isso está
 * errado**: `OrganizationsService.bootstrap()` roda os seeds dentro de
 * `withTenant(this.bootstrapDb, { organizationId })`, e `withTenant` executa
 * `set_config('app.current_org_id', ...)` como primeira instrução da transação
 * (`packages/db/src/tenant-context.ts`). As policies `organization_id = current_org_id()` que já
 * existiam admitiriam os INSERTs — o que faltava era **só o GRANT**, e o próprio erro que motivou a
 * 0048 era `permission denied for table audit_log`, não violação de policy.
 *
 * O resíduo que isto remove: com `with check (true)`, qualquer caminho futuro que use a pool de
 * bootstrap com um `organization_id` vindo do chamador consegue inserir linha em tenant alheio —
 * inclusive **forjar entrada no ledger imutável** de outra organização. Não era explorável hoje (a
 * pool só é usada por `bootstrap()`/`hasAnyOrganization()`), mas é uma primitiva de escrita
 * cross-tenant deixada armada para quem vier depois.
 *
 * ### 2. `cmcrm_app` tinha UPDATE em `platform_settings` sem nenhuma rota que escrevesse
 * A migration 0041 concedeu `update` prevendo uma tela de operações de plataforma **que não
 * existe** — as três referências a `platform_settings` no código são `selectFrom`. A tabela é da
 * INSTALAÇÃO e não tem RLS, então o privilégio ocioso significa: quem obtiver execução de query
 * pela role da aplicação afrouxa `rate_limit_*` e `upload_max_bytes_ceiling` de **todos** os
 * tenants de uma vez — justamente o controle que o guard de rate limit existe para impedir que um
 * tenant relaxe. O SELECT continua (o guard lê a configuração em cada request).
 */
const BOOTSTRAP_TABLES = ["approval_tiers", "taxonomy_terms", "integration_settings"] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of BOOTSTRAP_TABLES) {
    const policy = `${table}_bootstrap_insert`;
    await sql`drop policy if exists ${sql.raw(policy)} on ${sql.raw(table)}`.execute(db);
    await sql`
      create policy ${sql.raw(policy)} on ${sql.raw(table)}
        for insert to cmcrm_bootstrap
        with check (organization_id = current_org_id())
    `.execute(db);
  }

  await sql`drop policy if exists audit_log_bootstrap_insert on audit_log`.execute(db);
  await sql`
    create policy audit_log_bootstrap_insert on audit_log
      for insert to cmcrm_bootstrap
      with check (organization_id = current_org_id())
  `.execute(db);

  await sql`revoke update on platform_settings from cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`grant update on platform_settings to cmcrm_app`.execute(db);

  await sql`drop policy if exists audit_log_bootstrap_insert on audit_log`.execute(db);
  await sql`
    create policy audit_log_bootstrap_insert on audit_log
      for insert to cmcrm_bootstrap with check (true)
  `.execute(db);

  for (const table of BOOTSTRAP_TABLES) {
    const policy = `${table}_bootstrap_insert`;
    await sql`drop policy if exists ${sql.raw(policy)} on ${sql.raw(table)}`.execute(db);
    await sql`
      create policy ${sql.raw(policy)} on ${sql.raw(table)}
        for insert to cmcrm_bootstrap with check (true)
    `.execute(db);
  }
}
