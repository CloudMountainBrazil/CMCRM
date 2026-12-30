import { withScheduler, type Database } from "db";
import type { Kysely } from "kysely";

/** Só os ids das organizações, para o trabalho de fundo entrar em cada uma por `withTenant()`. */
export function scheduledOrganizations(db: Kysely<Database>) {
  return withScheduler(db, (trx) => trx.selectFrom("organizations").select("id").execute());
}
