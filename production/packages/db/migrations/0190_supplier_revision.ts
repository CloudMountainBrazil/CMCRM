import { sql, type Kysely } from "kysely";
export async function up(db: Kysely<unknown>) {
  await sql`set local lock_timeout='5s'`.execute(db);
  await sql`alter table supplier_events add column message_hash text,
 drop constraint supplier_events_state_check,add constraint supplier_events_state_check check(state in ('pending','approved','rejected','superseded'))`.execute(
    db,
  );
  await sql`create index supplier_revision_idx on supplier_events(organization_id,(proposal->>'reference'),((proposal->>'revision')::int))`.execute(
    db,
  );
}
export async function down(db: Kysely<unknown>) {
  await sql`do $$begin if exists(select 1 from supplier_events) then raise exception 'Preserve o histórico de fornecimento'; end if; end$$`.execute(
    db,
  );
  await sql`drop index supplier_revision_idx`.execute(db);
  await sql`alter table supplier_events drop column message_hash,drop constraint supplier_events_state_check,
 add constraint supplier_events_state_check check(state in ('pending','approved','rejected'))`.execute(
    db,
  );
}
