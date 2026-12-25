import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import {
  escreverExportacao,
  type TenantExportFile,
} from "../../src/modules/privacy/tenant-export.js";

/** O arquivo que o worker grava, montado em memória: mesma função, sem disco. */
export async function exportarTenant(
  db: Kysely<Database>,
  tenant: TenantContext,
): Promise<TenantExportFile> {
  let texto = "";
  await withTenant(db, tenant, (trx) =>
    escreverExportacao(trx, tenant.organizationId, async (trecho) => {
      texto += trecho;
    }),
  );
  return JSON.parse(texto) as TenantExportFile;
}
