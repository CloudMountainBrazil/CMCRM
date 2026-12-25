import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { lerPorta } from "../cmiam-integration/first-admin.js";

/**
 * Proteção do último administrador — a regra ÚNICA do CMCRM (CMIaM `docs/03`, §6 e regra 3 do plano
 * F4). Quem a usa: o desligamento local (`UsersTeamsService`), a troca de papel, a remoção e as
 * rotas de máquina R06 e R16. Mudar a definição de "administrador" é mudar aqui, e só aqui.
 *
 * **Trava:** `pg_advisory_xact_lock(hashtext(organization_id))`, tomada ANTES de contar e solta no
 * commit ou rollback. É um recurso único por tenant, não uma linha de tabela: duas transações que
 * contam uma o outro administrador esperam na MESMA trava em vez de formar um ciclo de `for update`
 * (QA F2, U-CRMA-01). O valor da chave é o mesmo em toda rota; é o que faz dois R06 simultâneos
 * serializarem. Quem recusa por último administrador recusa DENTRO desta transação, e a recusa não
 * muda nada, nem as sessões.
 *
 * **Administrador que conta:** `role = org_admin` e `status = ativo` (`convite-pendente` NÃO conta:
 * quem nunca entrou não administra). Na porta de máquina (R06) ele também precisa CONSEGUIR ENTRAR,
 * isto é, ter senha local ou vínculo ativo com o CMIaM (doc 03, "Administrador do produto"), porque
 * ali quem pede é uma chave de máquina e não há administrador humano garantido. No desligamento
 * local quem pede é um administrador logado e diferente do alvo (`assertNotSelf`): ele próprio
 * continua sendo um administrador que entra, então a exigência extra não mudaria o resultado.
 */
export async function lockOrganizationAdmins(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${organizationId}))`.execute(trx);
}

/** Existe OUTRO administrador que conta, além de `excludeUserId`? Chame depois de `lockOrganizationAdmins`. */
export async function existsOtherActiveAdmin(
  trx: Transaction<Database>,
  organizationId: string,
  excludeUserId: string,
  options: { mustBeAbleToLogIn?: boolean } = {},
): Promise<boolean> {
  // Porta do primeiro administrador aberta: quem nunca entrou não conta, e não há o que proteger.
  if ((await lerPorta(trx, organizationId)).aberta) return true;
  let query = trx
    .selectFrom("users as u")
    .select("u.id")
    .where("u.organization_id", "=", organizationId)
    .where("u.role", "=", "org_admin")
    .where("u.status", "=", "ativo")
    .where("u.id", "!=", excludeUserId)
    // Mestre desligado no CMIaM segue ativo, mas não administra: a senha só entra na janela.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("iam_account_link as d")
            .select("d.account_link_id")
            .whereRef("d.local_user_id", "=", "u.id")
            .where("d.master_offboarded_at", "is not", null),
        ),
      ),
    );
  if (options.mustBeAbleToLogIn) {
    query = query.where((eb) =>
      eb.or([
        eb("u.password_hash", "is not", null),
        eb.exists(
          eb
            .selectFrom("iam_account_link as l")
            .select("l.account_link_id")
            .whereRef("l.local_user_id", "=", "u.id")
            .where("l.status", "=", "active"),
        ),
      ]),
    );
  }
  return (await query.limit(1).executeTakeFirst()) !== undefined;
}
