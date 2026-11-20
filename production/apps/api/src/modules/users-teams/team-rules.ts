import type { Transaction } from "kysely";
import type { Database } from "db";

type Trx = Transaction<Database>;

/**
 * Regras de equipe que o caminho humano (`UsersTeamsService`) e o de máquina (CMIaM R11 a R13)
 * compartilham, para não haver duas versões do que é "gestor válido" ou "equipe em uso".
 */

/**
 * O gestor existe NESTA organização e está ativo (ou convidado). A FK do Postgres ignora RLS, então
 * sem esta leitura (sob `withTenant`) um `manager_user_id` de outra organização seria aceito.
 */
export async function isValidTeamManager(trx: Trx, managerUserId: string): Promise<boolean> {
  const manager = await trx
    .selectFrom("users")
    .select(["id", "status"])
    .where("id", "=", managerUserId)
    .executeTakeFirst();
  return (
    manager !== undefined && (manager.status === "ativo" || manager.status === "convite-pendente")
  );
}

/**
 * Trava a linha da equipe (`for update`) antes de decidir se pode sair. A meta de venda que referencia
 * a equipe toma `for key share` na linha ao ser inserida, que conflita com esta trava: uma meta
 * criada em paralelo ou aparece na contagem seguinte ou espera o commit. Sem isto, o `ON DELETE
 * CASCADE` de `sales_targets.team_id` apagaria uma meta que nasceu entre a contagem e o delete.
 */
export async function lockTeamRow(
  trx: Trx,
  teamId: string,
): Promise<{ id: string; name: string } | undefined> {
  return trx
    .selectFrom("teams")
    .select(["id", "name"])
    .where("id", "=", teamId)
    .forUpdate()
    .executeTakeFirst();
}

/** Pessoas ainda vinculadas à equipe (contas removidas não contam). */
export async function countTeamMembers(trx: Trx, teamId: string): Promise<number> {
  const row = await trx
    .selectFrom("users")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("team_id", "=", teamId)
    .where("status", "!=", "removido")
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/**
 * Metas de venda presas à equipe (qualquer período). `sales_targets.team_id` é `ON DELETE CASCADE`
 * (migration 0025): excluir a equipe apagaria o histórico de metas. Preservá-las anulando a
 * `team_id` não é opção: o CHECK `sales_targets_target_ck` exige user_id OU team_id, e uma meta sem
 * os dois seria lida como "meta da organização" (`sales-targets.service.ts`), isto é, o histórico
 * da equipe viraria meta da empresa inteira. Por isso a exclusão é RECUSADA enquanto houver meta.
 */
export async function countTeamSalesTargets(trx: Trx, teamId: string): Promise<number> {
  const row = await trx
    .selectFrom("sales_targets")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("team_id", "=", teamId)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}
