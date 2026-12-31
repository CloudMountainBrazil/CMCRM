import { sql, type Kysely } from "kysely";

/**
 * L13. `bids.informed` guarda o que a pessoa (ou o portal de fornecedores) disse da licitação:
 * objeto, valor e prazo, para a regra "Pode ser repetida" valer também sem número igual.
 *
 * R5-05: a trilha passa a registrar os domínios confiáveis e o perfil do Radar (modo automático e
 * responsável). Endereço, chave do conector e marcadores técnicos continuam de fora.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table bids add column informed jsonb`.execute(db);
  await sql`grant update(informed) on bids to cmcrm_app`.execute(db);
  await gatilhos(db, "address,connector_key_encrypted", "token");
  // O que foi informado no lead pode trazer texto livre: a trilha registra a mudança, sem o texto.
  await trilhaDosCertames(db, "informed");
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await trilhaDosCertames(db, "");
  await gatilhos(db, "address,domains,connector_key_encrypted", "profile,token");
  await sql`alter table bids drop column informed`.execute(db);
}

async function gatilhos(db: Kysely<unknown>, caixa: string, perfil: string): Promise<void> {
  for (const [tabela, fora] of [
    ["supplier_inbox", caixa],
    ["radar_profiles", perfil],
  ] as const) {
    await sql`drop trigger ${sql.id("audit_" + tabela)} on ${sql.table(tabela)}`.execute(db);
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela} ` +
          `for each row execute function audit_log_capture_ext('${fora}', 'organization_id', 'slim')`,
      )
      .execute(db);
  }
}

async function trilhaDosCertames(db: Kysely<unknown>, fora: string): Promise<void> {
  await sql`drop trigger audit_bids on bids`.execute(db);
  await sql
    .raw(
      `create trigger audit_bids after insert or update or delete on bids ` +
        `for each row execute function audit_log_capture_ext('${fora}', '', 'slim')`,
    )
    .execute(db);
}
