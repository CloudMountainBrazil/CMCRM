import { sql, type Kysely } from "kysely";

/**
 * CRM-B3 (dono, 07/12/2026: "Atribuir ao criador") — dá dono aos registros ANTIGOS sem dono.
 *
 * ## Por que
 * Com o recorte do CRM-B o Executivo e o Visualizador veem só o próprio. Registro com a coluna de
 * dono NULA não aparece para nenhum executivo e não abre antes de ser adotado.
 *
 * ## Regra (única, determinística)
 * Para cada linha com a coluna de dono NULA:
 * 1. CRIADOR, se conhecido E `users.status = 'ativo'` na MESMA organização. Criador = a coluna de
 *    autoria da própria tabela (`created_by_user_id`, onde existe) e, na falta dela, o ator da
 *    linha `insert` mais antiga da própria linha em `audit_log` (trigger da 0013);
 * 2. senão, o ADMINISTRADOR da organização: o `org_admin` ATIVO mais antigo
 *    (`created_at`, desempate por `id`);
 * 3. organização sem `org_admin` ativo e sem criador: a linha FICA nula e é contada como
 *    `sem_destino` (nada é inventado).
 *
 * ## Entidades (as que o CRM-B recorta por uma coluna de dono NULÁVEL)
 * `companies`, `people`, `leads`, `opportunities` (`owner_user_id`); `economic_groups`,
 * `proposals` (`responsible_user_id`); `tasks`, `communications` (`assignee_user_id`).
 * `meetings`, `documents` e `activities` não têm coluna de dono: o recorte usa a autoria
 * (`created_by_user_id`/`uploaded_by_user_id`), que é fato histórico e não se reescreve. O
 * administrador enxerga todos eles; só são CONTADOS (`sem_autor_nao_alterado`).
 *
 * ## Garantias
 * - Só `UPDATE` de linha com dono NULO; não apaga nada. Rodar de novo não muda nada (a segunda
 *   execução não encontra linha nula atribuível). `updated_at` NÃO é mexido (o gatilho
 *   `*_set_updated_at` fica desligado durante a migration): a ordem "alterado recentemente" das
 *   listas não pode virar "todos os registros antigos" por causa de uma correção de dono.
 * - RELATÓRIO: `owner_backfill_log` guarda UMA linha por registro alterado (ids e destino, sem
 *   dado pessoal) e é a base do rollback; o resumo por organização vai também para a trilha
 *   `audit_log` (`action = 'owner_backfill'`, `entity_table = 'organizations'`).
 *   Consulta: `select organization_id, entity_table, destination, count(*) from owner_backfill_log
 *   group by 1, 2, 3`.
 * - Exige dono com `BYPASSRLS`/superusuário (varre todas as organizações), como a 0127.
 *
 * ## Reversão
 * `down()` devolve a NULL só as linhas cujo dono ainda é o gravado no log (quem foi reatribuído
 * depois por uma pessoa não é desfeito) e remove o log. Para guardar o log antes de reverter, ver
 * o roteiro de publicação (backup `pg_dump` antes de aplicar).
 */
export const MIGRATION_TAG = "0146_owner_backfill_sem_dono";

interface OwnerEntity {
  table: string;
  column: string;
  /** coluna de autoria da própria tabela, quando existe */
  authorColumn?: string;
}

export const OWNER_ENTITIES: readonly OwnerEntity[] = [
  { table: "companies", column: "owner_user_id" },
  { table: "people", column: "owner_user_id" },
  { table: "leads", column: "owner_user_id" },
  { table: "opportunities", column: "owner_user_id" },
  { table: "economic_groups", column: "responsible_user_id" },
  { table: "proposals", column: "responsible_user_id", authorColumn: "created_by_user_id" },
  { table: "tasks", column: "assignee_user_id", authorColumn: "created_by_user_id" },
  { table: "communications", column: "assignee_user_id", authorColumn: "created_by_user_id" },
];

/** Entidades com recorte por AUTORIA (sem coluna de dono): só contadas, nunca alteradas. */
export const AUTHOR_ONLY_ENTITIES: readonly { table: string; column: string }[] = [
  { table: "meetings", column: "created_by_user_id" },
  { table: "documents", column: "uploaded_by_user_id" },
  { table: "activities", column: "created_by_user_id" },
];

type Counts = Record<string, { criador: number; admin: number; sem_destino: number }>;

/**
 * Núcleo idempotente: pode ser chamado de novo sem efeito. Devolve as contagens por organização
 * e entidade (o mesmo que foi para a trilha de auditoria).
 */
export async function backfillOwners(
  db: Kysely<unknown>,
): Promise<Record<string, { counts: Counts; sem_autor_nao_alterado: Record<string, number> }>> {
  const porOrg: Record<string, { counts: Counts; sem_autor_nao_alterado: Record<string, number> }> =
    {};
  const slot = (org: string) => (porOrg[org] ??= { counts: {}, sem_autor_nao_alterado: {} });

  for (const e of OWNER_ENTITIES) {
    const t = sql.table(e.table);
    const col = sql.id(e.column);
    const autor = e.authorColumn
      ? sql`coalesce(t.${sql.id(e.authorColumn)}, c.actor_user_id)`
      : sql`c.actor_user_id`;
    const trigger = sql.id(`${e.table}_set_updated_at`);

    await sql`alter table ${t} disable trigger ${trigger}`.execute(db);
    await sql`
      with admins as (
        select distinct on (organization_id) organization_id, id
          from users
         where role = 'org_admin' and status = 'ativo'
         order by organization_id, created_at, id
      ),
      criadores as (
        select distinct on (entity_id) entity_id, actor_user_id
          from audit_log
         where entity_table = ${e.table} and action = 'insert' and actor_user_id is not null
         order by entity_id, created_at, id
      ),
      alvo as (
        select t.id, t.organization_id,
               case when cu.id is not null then cu.id else adm.id end as novo,
               case when cu.id is not null then 'criador' else 'admin' end as destino
          from ${t} t
          left join criadores c on c.entity_id = t.id
          left join users cu
            on cu.id = ${autor} and cu.organization_id = t.organization_id and cu.status = 'ativo'
          left join admins adm on adm.organization_id = t.organization_id
         where t.${col} is null
      ),
      alterados as (
        update ${t} u set ${col} = a.novo
          from alvo a
         where u.id = a.id and u.${col} is null and a.novo is not null
        returning u.id, u.organization_id, a.novo, a.destino
      )
      insert into owner_backfill_log
        (migration, organization_id, entity_table, entity_id, owner_column, new_owner_user_id, destination)
      select ${MIGRATION_TAG}::text, organization_id, ${e.table}::text, id, ${e.column}::text, novo, destino
        from alterados
    `.execute(db);
    await sql`alter table ${t} enable trigger ${trigger}`.execute(db);
  }

  // Resumo por organização e entidade: do log (o que mudou) + o que continua nulo sem destino.
  const logRows = await sql<{
    organization_id: string;
    entity_table: string;
    destination: string;
    n: string;
  }>`
    select organization_id, entity_table, destination, count(*)::text as n
      from owner_backfill_log
     where migration = ${MIGRATION_TAG}
     group by 1, 2, 3
  `.execute(db);
  for (const r of logRows.rows) {
    const cell = (slot(r.organization_id).counts[r.entity_table] ??= {
      criador: 0,
      admin: 0,
      sem_destino: 0,
    });
    if (r.destination === "criador") cell.criador = Number(r.n);
    else cell.admin = Number(r.n);
  }
  for (const e of OWNER_ENTITIES) {
    const rest = await sql<{ organization_id: string; n: string }>`
      select organization_id, count(*)::text as n
        from ${sql.table(e.table)} where ${sql.id(e.column)} is null group by 1
    `.execute(db);
    for (const r of rest.rows) {
      const cell = (slot(r.organization_id).counts[e.table] ??= {
        criador: 0,
        admin: 0,
        sem_destino: 0,
      });
      cell.sem_destino = Number(r.n);
    }
  }
  for (const e of AUTHOR_ONLY_ENTITIES) {
    const rest = await sql<{ organization_id: string; n: string }>`
      select organization_id, count(*)::text as n
        from ${sql.table(e.table)} where ${sql.id(e.column)} is null group by 1
    `.execute(db);
    for (const r of rest.rows)
      slot(r.organization_id).sem_autor_nao_alterado[e.table] = Number(r.n);
  }
  return porOrg;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$
    begin
      if not exists (
        select 1 from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
      ) then
        raise exception 'owner_backfill precisa de dono com BYPASSRLS ou superusuario (current_user=%)', current_user;
      end if;
    end
    $$
  `.execute(db);

  await sql`
    create table owner_backfill_log (
      id uuid primary key default gen_random_uuid(),
      migration text not null,
      organization_id uuid not null,
      entity_table text not null,
      entity_id uuid not null,
      owner_column text not null,
      new_owner_user_id uuid not null,
      destination text not null check (destination in ('criador', 'admin')),
      created_at timestamptz not null default now(),
      unique (migration, entity_table, entity_id)
    )
  `.execute(db);
  await sql`alter table owner_backfill_log enable row level security`.execute(db);
  await sql`alter table owner_backfill_log force row level security`.execute(db);
  await sql`
    create policy owner_backfill_log_select on owner_backfill_log
    for select using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select on owner_backfill_log to cmcrm_app`.execute(db);

  const resumo = await backfillOwners(db);
  for (const [orgId, dados] of Object.entries(resumo)) {
    const alterou = Object.values(dados.counts).some((c) => c.criador + c.admin > 0);
    if (!alterou) continue;
    await sql`
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (${orgId}, null, 'owner_backfill', 'organizations', ${orgId},
              ${JSON.stringify({ migration: MIGRATION_TAG, ...dados })}::jsonb)
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const e of OWNER_ENTITIES) {
    const t = sql.table(e.table);
    const trigger = sql.id(`${e.table}_set_updated_at`);
    await sql`alter table ${t} disable trigger ${trigger}`.execute(db);
    await sql`
      update ${t} u set ${sql.id(e.column)} = null
        from owner_backfill_log l
       where l.migration = ${MIGRATION_TAG} and l.entity_table = ${e.table}
         and l.entity_id = u.id and u.${sql.id(e.column)} = l.new_owner_user_id
    `.execute(db);
    await sql`alter table ${t} enable trigger ${trigger}`.execute(db);
  }
  await sql`drop table owner_backfill_log`.execute(db);
}
