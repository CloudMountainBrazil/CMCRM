import { sql, type Kysely } from "kysely";

/**
 * LOTE20: quantas vezes o arquivo de um envio não pôde ser lido, e a falha de rotina que atinge
 * só uma organização, para o administrador dela ver. Só acrescenta; não é trilha.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`alter table presales_update_sends
    add column falhas_de_leitura integer not null default 0`);
  await q(`grant update (falhas_de_leitura) on presales_update_sends to cmcrm_app`);
  await q(`create table presales_envio_falhas (
    organization_id uuid not null references organizations on delete cascade,
    rotina text not null check (rotina in ('envios', 'verticais', 'retencao')),
    desde timestamptz not null default now(),
    primary key (organization_id, rotina))`);
  await q(`alter table presales_envio_falhas enable row level security`);
  await q(`alter table presales_envio_falhas force row level security`);
  await q(`revoke all on presales_envio_falhas from public, cmcrm_app`);
  await q(`create policy tenant on presales_envio_falhas for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`);
  await q(`grant select, insert, delete on presales_envio_falhas to cmcrm_app`);
  await q(`create trigger audit_presales_envio_falhas after insert or update or delete
    on presales_envio_falhas for each row
    execute function audit_log_capture_ext('', 'organization_id,rotina', 'slim')`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`drop table presales_envio_falhas`);
  await q(`alter table presales_update_sends drop column falhas_de_leitura`);
}
