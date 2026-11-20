import { sql, type Transaction } from "kysely";
import type { Database } from "db";

/**
 * Trava que serializa quem cria ou muda o MESMO e-mail, em qualquer organização: a unicidade por
 * `lower(email)` entre tenants é conferida por consulta (`AuthService.emailEmUsoNaInstalacao`), e
 * duas transações que consultam ao mesmo tempo não se enxergam. R02, R03 e o convite local
 * (`UsersTeamsService.inviteUser`) tomam esta MESMA trava antes de consultar; o índice único
 * `users_email_lower_key` (migration 0133) é a rede de baixo para quem não passar por ela.
 */
export async function lockEmail(trx: Transaction<Database>, email: string): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${"cmiam-email:" + email.trim().toLowerCase()}))`.execute(
    trx,
  );
}
