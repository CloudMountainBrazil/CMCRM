import { Kysely, sql } from "kysely";

/**
 * Fase 1 do plano de produção (doc 14 §2): perfis de permissão deixam de ser um catálogo
 * global fixo e viram **dado da organização**, com permissões em formato de DADOS
 * (`capabilities`, chaves que os guards leem) em vez do texto descritivo antigo
 * (`permissions`, pares categoria/nível que nunca foram lidos por nenhum guard — a
 * autorização real estava hardcoded por slug em 4 arquivos).
 *
 * O que muda no schema:
 * 1. `permission_profiles.organization_id` NOT NULL + RLS forçado (era reference data global
 *    sem tenant, migration 0003) — cada organização passa a ter os seus 4 perfis e pode
 *    criar/editar/excluir outros.
 * 2. `capabilities jsonb` — array de chaves de capacidade realmente aplicadas por um guard.
 *    Nenhuma chave entra no catálogo sem enforcement real (regra desta fase: capability sem
 *    guard é permissão de mentira).
 * 3. `is_system` — marca os 4 perfis criados junto com a organização. Podem ser editados
 *    (é o ponto da fase: perfil editável), mas não excluídos, e o `slug` deles é imutável
 *    porque a migração abaixo depende dele para religar usuários existentes.
 * 4. `permissions` (texto descritivo) é REMOVIDA — a tela de perfis passa a renderizar a
 *    matriz a partir do catálogo de capabilities exposto pela API.
 *
 * **Migração dos 4 perfis existentes sem quebrar organização nenhuma** (risco explicitamente
 * apontado no doc 14 §2 Fase 1): para cada organização já existente, os 4 perfis globais são
 * clonados com o mesmo `slug`/`name`/`job_role`, e todo `users.permission_profile_id` é
 * religado ao clone da PRÓPRIA organização antes de os globais serem apagados. As
 * capabilities atribuídas a cada clone reproduzem exatamente o comportamento hardcoded de
 * hoje, uma a uma:
 *   - `business.write`      → `business-write.guard.ts:59` concede a todos menos `visualizador`
 *   - `ai.governance`       → `ai-governance.guard.ts:59` concede só a `gestor-comercial`
 *   - `approvals.decide`    → `approval-decider.guard.ts:53-54` concede só a `gestor-comercial`
 *   - `sales_targets.write` → `sales-target-write.guard.ts:51` concede só a `executivo-comercial`
 *   - `reports.view`        → capability NOVA (guard novo em analytics/report-definitions, que
 *     hoje não têm guard nenhum além do JWT). Concedida aos QUATRO perfis de propósito: o
 *     catálogo do doc 01 §13.3/§13.5 diz "Relatórios: sem acesso" para executivo-comercial e
 *     pré-vendas, mas o backend nunca aplicou isso — passar a aplicar agora tiraria acesso de
 *     usuários reais em organizações existentes, que é exatamente o que esta migração não pode
 *     fazer. A capability existe e é aplicada de verdade (um perfil NOVO criado sem ela recebe
 *     403 real); a decisão de restringir os perfis de sistema fica para o admin de cada
 *     organização, na tela de perfis.
 * `org_admin` continua sendo papel estrutural fora deste modelo (superset, nunca depende de
 * perfil) — nenhum dos guards muda nesse ponto.
 */

const CAPABILITIES_BY_SLUG: Record<string, string[]> = {
  "executivo-comercial": ["business.write", "reports.view", "sales_targets.write"],
  "gestor-comercial": ["business.write", "reports.view", "ai.governance", "approvals.decide"],
  "pre-vendas": ["business.write", "reports.view"],
  visualizador: ["reports.view"],
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("permission_profiles")
    .addColumn("organization_id", "uuid", (c) =>
      c.references("organizations.id").onDelete("cascade"),
    )
    .addColumn("capabilities", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("is_system", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // `slug` era único global; passa a ser único POR organização.
  await sql`alter table permission_profiles drop constraint if exists permission_profiles_slug_key`.execute(
    db,
  );

  // Clona os 4 perfis globais para cada organização existente. `cross join` porque o
  // catálogo é o mesmo para todas — a partir daqui cada uma segue seu próprio caminho.
  for (const [slug, capabilities] of Object.entries(CAPABILITIES_BY_SLUG)) {
    await sql`
      insert into permission_profiles (organization_id, slug, name, job_role, permissions, capabilities, is_system)
      select o.id, p.slug, p.name, p.job_role, p.permissions, ${JSON.stringify(capabilities)}::jsonb, true
      from organizations o
      cross join permission_profiles p
      where p.organization_id is null and p.slug = ${slug}
    `.execute(db);
  }

  // Religa cada usuário ao clone da própria organização ANTES de apagar os globais — sem
  // isso a FK derrubaria a migration (ou, pior, zeraria o perfil de todo mundo).
  await sql`
    update users u
    set permission_profile_id = novo.id
    from permission_profiles antigo, permission_profiles novo
    where u.permission_profile_id = antigo.id
      and antigo.organization_id is null
      and novo.organization_id = u.organization_id
      and novo.slug = antigo.slug
  `.execute(db);

  await sql`delete from permission_profiles where organization_id is null`.execute(db);

  await sql`alter table permission_profiles alter column organization_id set not null`.execute(db);
  await sql`alter table permission_profiles add constraint permission_profiles_org_slug_key unique (organization_id, slug)`.execute(
    db,
  );
  await sql`create index permission_profiles_org_idx on permission_profiles (organization_id)`.execute(
    db,
  );

  // Texto descritivo antigo sai de cena (doc 14: "permissões como DADOS, não texto
  // descritivo"). A UI passa a montar a matriz a partir do catálogo de capabilities.
  await db.schema.alterTable("permission_profiles").dropColumn("permissions").execute();

  await sql`alter table permission_profiles enable row level security`.execute(db);
  await sql`alter table permission_profiles force row level security`.execute(db);
  await sql`create policy permission_profiles_select on permission_profiles for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy permission_profiles_insert on permission_profiles for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy permission_profiles_update on permission_profiles for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy permission_profiles_delete on permission_profiles for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on permission_profiles to cmcrm_app`.execute(db);

  // Bootstrap de organização nova (`POST /organizations/bootstrap`, pool `cmcrm_bootstrap`)
  // passa a criar os 4 perfis da organização — mesma disciplina de privilégio mínimo da
  // migration 0003: só INSERT, policy restrita à role.
  await sql`grant insert on permission_profiles to cmcrm_bootstrap`.execute(db);
  await sql`create policy permission_profiles_bootstrap_insert on permission_profiles for insert to cmcrm_bootstrap with check (true)`.execute(
    db,
  );

  // Auditoria: só UPDATE/DELETE, mesmo recorte já usado por `users`/`teams` na migration
  // 0013. INSERT fica de fora pelo mesmo motivo documentado lá — a transação de bootstrap
  // roda com `cmcrm_bootstrap`, que não tem GRANT em `audit_log`, e um trigger AFTER INSERT
  // faria o bootstrap inteiro falhar. A criação de perfil pela UI é auditada explicitamente
  // pelo service (que roda como `cmcrm_app`, sob `withTenant()`).
  await sql`
    create trigger audit_permission_profiles after update or delete on permission_profiles
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_permission_profiles on permission_profiles`.execute(db);
  await sql`drop policy if exists permission_profiles_bootstrap_insert on permission_profiles`.execute(
    db,
  );
  await sql`revoke insert on permission_profiles from cmcrm_bootstrap`.execute(db);
  await sql`drop policy if exists permission_profiles_delete on permission_profiles`.execute(db);
  await sql`drop policy if exists permission_profiles_update on permission_profiles`.execute(db);
  await sql`drop policy if exists permission_profiles_insert on permission_profiles`.execute(db);
  await sql`drop policy if exists permission_profiles_select on permission_profiles`.execute(db);
  await sql`revoke insert, update, delete on permission_profiles from cmcrm_app`.execute(db);
  await sql`alter table permission_profiles disable row level security`.execute(db);

  await db.schema
    .alterTable("permission_profiles")
    .addColumn("permissions", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();

  await sql`drop index if exists permission_profiles_org_idx`.execute(db);
  await sql`alter table permission_profiles drop constraint if exists permission_profiles_org_slug_key`.execute(
    db,
  );

  // Volta ao catálogo global: desduplica os clones por slug, religa os usuários e restaura
  // a unicidade global do slug. `distinct on` mantém um clone por slug (todos têm o mesmo
  // name/job_role, é clone literal).
  await sql`
    with sobreviventes as (
      select distinct on (slug) id, slug from permission_profiles order by slug, created_at
    )
    update users u
    set permission_profile_id = s.id
    from permission_profiles p
    join sobreviventes s on s.slug = p.slug
    where u.permission_profile_id = p.id
  `.execute(db);
  await sql`
    delete from permission_profiles p
    where p.id not in (select distinct on (slug) id from permission_profiles order by slug, created_at)
  `.execute(db);

  // O `up()` desta migration faz `alter column organization_id set not null` — sem desfazer
  // essa constraint aqui, o `update` seguinte (que zera organization_id para voltar ao
  // catálogo global) estoura violação NOT NULL. É o achado do §8 item 39 do doc 16: o down()
  // nunca tinha sido exercitado de ponta a ponta antes do teste de round-trip existir.
  await sql`alter table permission_profiles alter column organization_id drop not null`.execute(db);
  await sql`update permission_profiles set organization_id = null`.execute(db);

  await db.schema
    .alterTable("permission_profiles")
    .dropColumn("updated_at")
    .dropColumn("is_system")
    .dropColumn("capabilities")
    .dropColumn("organization_id")
    .execute();

  await sql`alter table permission_profiles add constraint permission_profiles_slug_key unique (slug)`.execute(
    db,
  );
}
