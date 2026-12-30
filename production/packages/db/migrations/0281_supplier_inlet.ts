import { sql, type Kysely } from "kysely";

/**
 * L10 (caixa exclusiva de fornecedores), sobre `supplier_inbox` e `supplier_events` da 0188.
 * Só acrescenta: chave do conector gerada na tela (cifrada), atribuição de triagem e o registro do
 * que foi isolado, sem remetente, assunto, corpo ou anexo.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table supplier_inbox add column connector_key_encrypted text,
    add column connector_key_at timestamptz`.execute(db);
  await sql`alter table supplier_events add column assigned_by uuid references users`.execute(db);

  await sql`create table supplier_isolated(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 message_hash text not null,
 reason text not null check(reason in ('destinatario','origem-nao-autenticada','dominio-desconhecido','anexo-infectado','formato','versao-divergente')),
 domain text not null default '', created_at timestamptz not null default now(),
 unique(organization_id,message_hash,reason))`.execute(db);
  await sql`create index supplier_isolated_idx on supplier_isolated(organization_id,created_at desc)`.execute(
    db,
  );
  await sql`alter table supplier_isolated enable row level security`.execute(db);
  await sql`alter table supplier_isolated force row level security`.execute(db);
  await sql`revoke all on supplier_isolated from public,cmcrm_app`.execute(db);
  await sql`create policy tenant on supplier_isolated for all to cmcrm_app using (organization_id=current_org_id()) with check (organization_id=current_org_id())`.execute(
    db,
  );
  await sql`grant select,insert on supplier_isolated to cmcrm_app`.execute(db);
  await sql`create trigger audit_supplier_isolated after insert or update or delete on supplier_isolated for each row execute function audit_log_capture_ext('message_hash', '', 'slim')`.execute(
    db,
  );
  // A chave do conector não entra na trilha.
  await sql`drop trigger audit_supplier_inbox on supplier_inbox`.execute(db);
  await sql`create trigger audit_supplier_inbox after insert or update or delete on supplier_inbox for each row execute function audit_log_capture_ext('address,domains,connector_key_encrypted', 'organization_id', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists(select 1 from supplier_isolated) then raise exception 'Preserve o histórico da caixa de fornecedores'; end if; end$$`.execute(
    db,
  );
  await sql`drop table supplier_isolated`.execute(db);
  await sql`alter table supplier_events drop column assigned_by`.execute(db);
  await sql`alter table supplier_inbox drop column connector_key_encrypted, drop column connector_key_at`.execute(
    db,
  );
}
