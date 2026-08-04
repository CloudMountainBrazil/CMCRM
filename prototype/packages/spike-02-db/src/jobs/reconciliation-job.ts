import type { Kysely } from "kysely";
import type { Database } from "../types.js";
import { withTenant } from "../tenant-context.js";

/**
 * Job de sistema (ex.: rodaria num worker do Temporal/cron, sem requisição HTTP e sem
 * usuário logado — princípio backend-first, doc 09 §1). Não recebe req/session/token,
 * só o organizationId (que num worker real viria de uma fila/agendamento, não de cookie).
 * Reaplica o mesmo helper withTenant() usado pelas rotas HTTP: a garantia de isolamento
 * não é "código de middleware de request", é a transação Postgres — por isso funciona
 * idêntico aqui.
 */
export async function runReconciliationJob(appDb: Kysely<Database>, organizationId: string): Promise<number> {
  return withTenant(appDb, { organizationId }, async (trx) => {
    const companies = await trx.selectFrom("companies").select(["id", "pipeline_value"]).execute();
    for (const company of companies) {
      await trx.updateTable("companies").set({ pipeline_value: company.pipeline_value }).where("id", "=", company.id).execute();
    }
    return companies.length;
  });
}
