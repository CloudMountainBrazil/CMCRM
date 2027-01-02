import { sql, type Kysely } from "kysely";

/**
 * LOTE24. Só acrescenta: a chave que a tela manda em cada criação. Repetir o mesmo pedido (mesma
 * pessoa, chave, rota e corpo) não grava outro registro. Guarda só identificadores e números da
 * resposta, sem texto de pessoa; a linha vale por um dia.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`create table chaves_de_criacao (
    organization_id uuid not null references organizations on delete cascade,
    user_id uuid not null,
    chave uuid not null,
    rota text not null,
    corpo_hash text not null,
    resposta jsonb,
    concluida_em timestamptz,
    created_at timestamptz not null default now(),
    primary key (organization_id, user_id, chave, rota, corpo_hash))`);
  await q(`alter table chaves_de_criacao enable row level security`);
  await q(`alter table chaves_de_criacao force row level security`);
  await q(`revoke all on chaves_de_criacao from public, cmcrm_app`);
  await q(`create policy tenant on chaves_de_criacao for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`);
  await q(`grant select, insert, delete, update (resposta, concluida_em) on chaves_de_criacao
    to cmcrm_app`);
  await q(`create trigger audit_chaves_de_criacao after insert or delete
    on chaves_de_criacao for each row
    execute function audit_log_capture_ext('resposta',
      'organization_id,user_id,chave,rota,corpo_hash', 'slim')`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table chaves_de_criacao`.execute(db);
}
