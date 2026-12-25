import type { Transaction } from "kysely";
import type { Database } from "db";
import { isOwnRowsProfile, resolveOwnRowsViewer } from "../permissions/row-scope.js";

/**
 * Carteira: quem só vê o seu enxerga o grupo que tem empresa SUA. Grupo sem empresa nenhuma,
 * sem responsável alheio e sem controladora alheia não tem nada de outro a ver: aceita o
 * primeiro vínculo (`emptyAllowed`) e aparece para quem o criou.
 */
export async function groupVisibleTo(
  trx: Transaction<Database>,
  viewerEmail: string,
  groupId: string,
  options: { emptyAllowed?: boolean } = {},
): Promise<boolean> {
  const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
  if (!viewer) return false;
  if (!isOwnRowsProfile(viewer)) return true;

  const members = await trx
    .selectFrom("companies")
    .select(["owner_user_id as ownerUserId", "archived_at as archivedAt"])
    .where("economic_group_id", "=", groupId)
    .execute();
  if (members.some((m) => m.ownerUserId === viewer.userId && !m.archivedAt)) return true;
  if (members.length > 0) return false;

  const group = await trx
    .selectFrom("economic_groups")
    .select([
      "responsible_user_id as responsibleUserId",
      "controlling_company_id as controllingCompanyId",
    ])
    .where("id", "=", groupId)
    .executeTakeFirst();
  if (!group) return false;
  if (group.responsibleUserId && group.responsibleUserId !== viewer.userId) return false;
  if (group.controllingCompanyId) {
    const controlling = await trx
      .selectFrom("companies")
      .select("id")
      .where("id", "=", group.controllingCompanyId)
      .where("owner_user_id", "=", viewer.userId)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!controlling) return false;
  }
  if (options.emptyAllowed) return true;

  // O autor vem da trilha: `economic_groups` não tem coluna de criador.
  const created = await trx
    .selectFrom("audit_log")
    .select("entity_id")
    .where("entity_table", "=", "economic_groups")
    .where("entity_id", "=", groupId)
    .where("action", "=", "insert")
    .where("actor_user_id", "=", viewer.userId)
    .executeTakeFirst();
  return created !== undefined;
}
