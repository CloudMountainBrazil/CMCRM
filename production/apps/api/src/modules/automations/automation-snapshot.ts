/** O retrato vive em `db` (API e worker leem o mesmo); aqui fica só o "arquivado" dos ganchos. */
import type { Transaction } from "kysely";
import type { Database } from "db";
import {
  CUSTOM_FIELD_ENTITY_TABLE,
  type CustomFieldEntityType,
} from "../custom-fields/custom-fields.constants.js";

export {
  AUTOMATION_NATIVE_FIELDS,
  buildAutomationSnapshot,
  diffNativeFields,
  readNativeFields,
} from "db";

/**
 * D-AUTOMACOES (dono, 09/11/2026) — "registro arquivado não dispara regra". `opportunity`
 * não tem `archived_at` (migration 0115 só cobriu as 9 tabelas de `ArchivableTable` em
 * `permissions/archive.ts`, `opportunities` fica de fora — o lifecycle dela é
 * `status`/`deleted_at`, migration 0105); "arquivada" para ela, no sentido que importa para
 * automação (registro morto, não deve mais disparar nada), é `deleted_at IS NOT NULL`.
 */
export async function isEntityArchivedForAutomation(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
  entityId: string,
): Promise<boolean> {
  if (entityType === "opportunity") {
    const row = await trx
      .selectFrom("opportunities")
      .select(["deleted_at as deletedAt"])
      .where("id", "=", entityId)
      .executeTakeFirst();
    return row?.deletedAt != null;
  }
  const table = CUSTOM_FIELD_ENTITY_TABLE[entityType];
  const row = await trx
    .selectFrom(table)
    .select(["archived_at as archivedAt"])
    .where("id", "=", entityId)
    .executeTakeFirst();
  return row?.archivedAt != null;
}
