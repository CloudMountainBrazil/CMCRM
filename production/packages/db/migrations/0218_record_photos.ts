import { sql, type Kysely } from "kysely";

/**
 * R4-3-006: foto opcional e privada de pessoa, empresa e grupo econômico. A imagem já chega aqui
 * recodificada pela API (sem metadado) e fica no banco: a RLS isola, a exportação leva junto e
 * apagar a linha apaga o arquivo. Só de acréscimo. Nada de demanda lê esta tabela.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`
    create table record_photos (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      person_id uuid unique references people(id) on delete cascade,
      company_id uuid unique references companies(id) on delete cascade,
      economic_group_id uuid unique references economic_groups(id) on delete cascade,
      image text not null,
      thumb text not null,
      sha256 text not null,
      size_bytes integer not null,
      updated_by_user_id uuid references users(id) on delete set null,
      updated_at timestamptz not null default clock_timestamp(),
      constraint record_photos_um_cadastro check (num_nonnulls(person_id, company_id, economic_group_id) = 1)
    )
  `.execute(db);
  await sql`alter table record_photos enable row level security`.execute(db);
  await sql`alter table record_photos force row level security`.execute(db);
  await sql`create policy record_photos_tenant on record_photos using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on record_photos to cmcrm_app`.execute(db);
  // Trilha: quem trocou e quando; a imagem não entra.
  await sql`create trigger audit_record_photos after insert or update or delete on record_photos for each row execute function audit_log_capture_ext('image,thumb', '')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists record_photos`.execute(db);
}
