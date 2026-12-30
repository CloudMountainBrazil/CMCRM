import { sql, type Kysely } from "kysely";

/**
 * Mensagens da equipe (L11): grupos e retenção (R11-01, R11-02, R11-04).
 *
 * A mensagem de grupo mora em `team_letters`, com a mesma cifra, a mesma ocultação e a mesma
 * trilha. Quem entra num grupo lê só o que chegou depois; quem sai não lê mais nada. O papel de
 * administrador não abre conversa: não há policy para ele.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table team_groups (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references organizations on delete cascade,
 name text not null check(btrim(name) <> '' and char_length(name) <= 200),
 owner_id uuid not null references users,
 created_at timestamptz not null default now(),
 unique(organization_id,id))`.execute(db);
  await sql`create table team_group_members (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references organizations on delete cascade,
 group_id uuid not null, user_id uuid not null references users,
 joined_at timestamptz not null default now(), left_at timestamptz,
 unique(organization_id,group_id,user_id),
 foreign key(organization_id,group_id) references team_groups(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index team_group_members_user on team_group_members(organization_id,user_id) where left_at is null`.execute(
    db,
  );
  for (const name of ["team_groups", "team_group_members"]) {
    const table = sql.table(name);
    await sql`alter table ${table} enable row level security`.execute(db);
    await sql`alter table ${table} force row level security`.execute(db);
    await sql`revoke all on ${table} from public,cmcrm_app`.execute(db);
  }
  await sql`create policy tenant on team_groups for all to cmcrm_app using(organization_id=current_org_id()) with check(organization_id=current_org_id())`.execute(
    db,
  );
  await sql`grant select,insert on team_groups to cmcrm_app`.execute(db);
  await sql`grant update(name,owner_id) on team_groups to cmcrm_app`.execute(db);
  await sql`create policy tenant_read on team_group_members for select to cmcrm_app using(organization_id=current_org_id())`.execute(
    db,
  );
  // Entrada: só o dono do grupo (ou qualquer um, se o dono foi desativado). Saída: o próprio também.
  const manages = sql`exists(select 1 from team_groups g join users o on o.id=g.owner_id
 where g.id=team_group_members.group_id
 and (g.owner_id=nullif(current_setting('app.current_actor_user_id',true),'')::uuid or o.status<>'ativo'))`;
  await sql`create policy manager_insert on team_group_members for insert to cmcrm_app
    with check (organization_id=current_org_id() and ${manages})`.execute(db);
  await sql`create policy manager_update on team_group_members for update to cmcrm_app
    using (organization_id=current_org_id())
    with check (organization_id=current_org_id() and (${manages}
      or (left_at is not null and user_id=nullif(current_setting('app.current_actor_user_id',true),'')::uuid)))`.execute(
    db,
  );
  await sql`grant select,insert on team_group_members to cmcrm_app`.execute(db);
  await sql`grant update(joined_at,left_at) on team_group_members to cmcrm_app`.execute(db);

  await sql`alter table team_letters alter column recipient drop not null,
    add column group_id uuid,
    add constraint team_letters_target check(num_nonnulls(recipient,group_id)=1),
    add constraint team_letters_group_fk foreign key(organization_id,group_id)
      references team_groups(organization_id,id) on delete cascade`.execute(db);
  await sql`create index team_group_letters on team_letters(organization_id,group_id,seq desc) where group_id is not null`.execute(
    db,
  );
  await sql`drop policy participants on team_letters`.execute(db);
  await sql`drop policy author on team_letters`.execute(db);
  await sql`create policy participants on team_letters for select to cmcrm_app using
 (organization_id=current_org_id() and (
   (group_id is null and nullif(current_setting('app.current_actor_user_id',true),'')::uuid in (sender,recipient))
   or exists(select 1 from team_group_members m where m.group_id=team_letters.group_id and m.left_at is null
     and m.user_id=nullif(current_setting('app.current_actor_user_id',true),'')::uuid
     and m.joined_at<=team_letters.sent_at)))`.execute(db);
  await sql`create policy author on team_letters for insert to cmcrm_app with check
 (organization_id=current_org_id() and sender=nullif(current_setting('app.current_actor_user_id',true),'')::uuid
 and exists(select 1 from users u where u.id=sender and u.organization_id=current_org_id() and u.status='ativo')
 and (exists(select 1 from users u where u.id=recipient and u.organization_id=current_org_id() and u.status='ativo')
   or exists(select 1 from team_group_members m where m.group_id=team_letters.group_id and m.user_id=sender and m.left_at is null)))`.execute(
    db,
  );
  // Expurgo por retenção: só com a operação declarada, como a ocultação.
  await sql`create policy privacy_delete on team_letters for delete to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')`.execute(
    db,
  );
  await sql`grant delete on team_letters to cmcrm_app`.execute(db);

  await sql`create trigger audit_team_groups after insert or update or delete on team_groups for each row execute function audit_log_capture_ext('name', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_team_group_members after insert or update or delete on team_group_members for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists(select 1 from team_groups) then raise exception 'Preserve os grupos e as mensagens antes de reverter.';end if; end$$`.execute(
    db,
  );
  await sql`drop policy privacy_delete on team_letters`.execute(db);
  await sql`revoke delete on team_letters from cmcrm_app`.execute(db);
  await sql`drop policy participants on team_letters`.execute(db);
  await sql`drop policy author on team_letters`.execute(db);
  await sql`drop index team_group_letters`.execute(db);
  await sql`alter table team_letters drop constraint team_letters_group_fk,
    drop constraint team_letters_target, drop column group_id,
    alter column recipient set not null`.execute(db);
  await sql`create policy participants on team_letters for select to cmcrm_app using
 (organization_id=current_org_id() and nullif(current_setting('app.current_actor_user_id',true),'')::uuid in (sender,recipient))`.execute(
    db,
  );
  await sql`create policy author on team_letters for insert to cmcrm_app with check
 (organization_id=current_org_id() and sender=nullif(current_setting('app.current_actor_user_id',true),'')::uuid
 and exists(select 1 from users u where u.id=recipient and u.organization_id=current_org_id() and u.status='ativo')
 and exists(select 1 from users u where u.id=sender and u.organization_id=current_org_id() and u.status='ativo'))`.execute(
    db,
  );
  await sql`drop table team_group_members,team_groups`.execute(db);
}
