import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — segunda metade da correção do bootstrap
 * quebrado (a primeira é a migration 0047).
 *
 * O sintoma, depois de conceder INSERT nas tabelas de configuração: `POST /organizations/bootstrap`
 * continuava em **500**, agora com `permission denied for table audit_log`.
 *
 * A causa: as tabelas que a Fase 3 passou a semear no bootstrap (`approval_tiers`,
 * `taxonomy_terms`) têm trigger de auditoria (`audit_log_capture()`), e o trigger insere em
 * `audit_log` **com os privilégios de quem disparou a operação** — no bootstrap, a role
 * `cmcrm_bootstrap`, que só tinha INSERT nas tabelas de negócio. `permission_profiles`, semeado no
 * bootstrap desde a Fase 1, nunca tropeçou nisto porque não está na lista de tabelas auditadas das
 * migrations 0013/0015.
 *
 * A correção: **INSERT apenas**, nunca SELECT/UPDATE/DELETE. Isso preserva as duas propriedades que
 * a Fase 1 estabeleceu para o ledger e que a revisão de segurança daquela fase validou:
 * - **imutável** — nenhuma role de aplicação pode alterar ou apagar linha de `audit_log`
 *   (só `cmcrm_retention`, e só DELETE, para o expurgo de retenção);
 * - **não legível pelo bootstrap** — sem SELECT, a role restrita não consegue ler a trilha de
 *   ninguém, o que importa porque suas policies são `with check (true)` (durante o bootstrap não
 *   existe `current_org_id()` para filtrar).
 *
 * O efeito colateral é desejável: a criação da organização passa a **deixar rastro** em
 * `audit_log` — as faixas de alçada e as taxonomias iniciais ficam registradas com o mesmo
 * mecanismo de toda outra mudança de configuração, em vez de aparecerem do nada na trilha.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`grant insert on audit_log to cmcrm_bootstrap`.execute(db);
  /**
   * `audit_log` tem RLS forçado e a policy de INSERT da migration 0013 é
   * `with check (organization_id = current_org_id())` — que no bootstrap é nula. Precisa de uma
   * policy própria para a role restrita, mesmo padrão de `permission_profiles_bootstrap_insert`.
   */
  await sql`
    create policy audit_log_bootstrap_insert on audit_log
      for insert to cmcrm_bootstrap with check (true)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists audit_log_bootstrap_insert on audit_log`.execute(db);
  await sql`revoke insert on audit_log from cmcrm_bootstrap`.execute(db);
}
