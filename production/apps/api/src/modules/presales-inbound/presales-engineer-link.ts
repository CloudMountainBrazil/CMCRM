import { isUUID } from "class-validator";
import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * CRM-VIDEO2 (D4): quem o CMPCP diz que assumiu o projeto vira o Pré-vendas da oportunidade
 * (`opportunities.presales_user_id`) quando essa pessoa também é usuária do CRM. É o que a regra
 * de visibilidade (dono OU Pré-vendas) usa para o engenheiro enxergar a oportunidade.
 *
 * `crm_user_id` identifica a pessoa por UM destes ids: o `users.id` do CRM ou o id da conta no
 * CMIaM (`iam_account_link.external_id`, vínculo ativo). Vale para a criação e para os eventos que
 * chegam DEPOIS dela (`assigned`/`reassigned` e o retrato do projeto): a oportunidade já existe
 * quando o engenheiro assume. Id que não resolve não mexe em nada (a pessoa pode não ter conta aqui).
 */
export async function resolverUsuarioDoCrm(
  trx: Transaction<Database>,
  candidato: string | null | undefined,
): Promise<string | null> {
  if (!candidato || !isUUID(candidato)) return null;
  const usuario = await trx
    .selectFrom("users")
    .select("id")
    .where("id", "=", candidato)
    .executeTakeFirst();
  if (usuario) return usuario.id;
  const vinculo = await trx
    .selectFrom("iam_account_link")
    .select("local_user_id")
    .where("external_id", "=", candidato)
    .where("status", "=", "active")
    .executeTakeFirst();
  return vinculo?.local_user_id ?? null;
}

/** Grava o Pré-vendas da oportunidade; devolve se a oportunidade mudou. Nunca limpa o campo. */
export async function vincularPreVendasDaOportunidade(
  trx: Transaction<Database>,
  opportunityId: string,
  crmUserId: string | null | undefined,
): Promise<boolean> {
  const usuarioId = await resolverUsuarioDoCrm(trx, crmUserId);
  if (!usuarioId) return false;
  const res = await trx
    .updateTable("opportunities")
    .set({ presales_user_id: usuarioId })
    .where("id", "=", opportunityId)
    .where((eb) =>
      eb.or([eb("presales_user_id", "is", null), eb("presales_user_id", "!=", usuarioId)]),
    )
    .executeTakeFirst();
  return Number(res.numUpdatedRows) > 0;
}
