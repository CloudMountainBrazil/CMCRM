import { sql, type Kysely } from "kysely";

/**
 * F4 do CMIaM, SEC-1 (19/11/2026), achado 6 — o e-mail é único em toda a instalação, e agora o
 * banco garante.
 *
 * O login recebe e-mail e senha e descobre a organização sozinho; R02/R03 e o convite local recusam
 * e-mail que já tem dono em OUTRA organização, mas só por consulta. A unicidade da tabela
 * (`users_org_email_key`) é por organização e por igualdade exata, então duas criações simultâneas
 * (ou `Ana@x` e `ana@x`) passavam. Este índice funcional é a rede de baixo, e é também o índice que a
 * busca por `lower(email)` (`AuthService.emailEmUsoNaInstalacao`) não tinha.
 *
 * Contas removidas guardam `removido+<id>@cmcrm.invalid` (único por conta), então não colidem.
 * Se já houver e-mail duplicado entre organizações, a migration PARA com a contagem (sem listar
 * e-mail) em vez de apagar ou renomear dado de alguém: a limpeza é decisão do dono do dado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<{ grupos: string }>`
    select count(*)::text as grupos
    from (select 1 from users group by lower(email) having count(*) > 1) d`.execute(db);
  const grupos = Number(rows[0]?.grupos ?? 0);
  if (grupos > 0) {
    throw new Error(
      `0133: ${grupos} e-mail(s) repetido(s) entre contas (lower(email)); resolva antes de criar users_email_lower_key`,
    );
  }
  await sql`create unique index users_email_lower_key on users (lower(email))`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists users_email_lower_key`.execute(db);
}
