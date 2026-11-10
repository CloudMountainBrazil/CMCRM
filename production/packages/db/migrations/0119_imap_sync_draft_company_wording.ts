import { sql, type Kysely } from "kysely";

const OLD_TEXT = "Rascunho — criada automaticamente a partir de e-mail inbound (doc 12 §3 Fase 13)";
const NEW_TEXT = "Rascunho — criada automaticamente a partir de um e-mail recebido";

/**
 * CMCRM-009 (linguagem interna exposta ao cliente) — `imap-sync.ts` grava, em
 * `companies.relationship_status`, um texto com referência a documento interno ("doc 12 §3 Fase
 * 13") desde a migration 0024. O campo é texto livre só EXIBIDO (`CompaniesPage.tsx`,
 * `CompanyDetailPage.tsx`) — nenhum filtro/automação/exportação/IA lê o valor, então trocar o
 * texto aqui não afeta nada além do que o usuário vê. O código já foi corrigido para gravar o
 * texto novo a partir de agora; esta migration só alcança as linhas já existentes.
 *
 * Idempotente: roda em cima de `relationship_status = ${OLD_TEXT}` exato, então rodar de novo
 * não faz nada (zero linhas bateriam o `where`). `down()` só reverte as linhas com o texto NOVO
 * de volta ao antigo — não toca em `relationship_status` que o próprio usuário já tenha
 * editado depois.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`update companies set relationship_status = ${NEW_TEXT} where relationship_status = ${OLD_TEXT}`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`update companies set relationship_status = ${OLD_TEXT} where relationship_status = ${NEW_TEXT}`.execute(
    db,
  );
}
