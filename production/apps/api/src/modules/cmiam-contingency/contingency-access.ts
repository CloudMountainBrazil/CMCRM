import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * F4 do CMIaM, C6 — o que a conta perde do acesso de contingência quando o CMIaM a desliga (R06) ou
 * a elimina (R19, `eraseUserAccount`): os códigos CRM-... (apagados, nunca mais conferem) e as
 * liberações temporárias AINDA NÃO USADAS (marcadas `revoked_at`; a pendente de aprovação também).
 * Regra 9 do plano F4. Roda na transação do efeito, junto de `iam_contingency_credential`.
 *
 * `apagarLiberacoes`: na eliminação (R19) as liberações DA conta saem de vez — o `reason` é texto
 * livre e pode citar a pessoa; no desligamento (R06) ficam revogadas, como trilha.
 */
export async function invalidarAcessoDeContingencia(
  trx: Transaction<Database>,
  organizationId: string,
  localUserId: string,
  opcoes: { apagarLiberacoes?: boolean } = {},
): Promise<void> {
  await trx
    .deleteFrom("iam_contingency_code")
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", localUserId)
    .execute();
  if (opcoes.apagarLiberacoes) {
    await trx
      .deleteFrom("iam_temporary_access")
      .where("organization_id", "=", organizationId)
      .where("local_user_id", "=", localUserId)
      .execute();
    return;
  }
  await trx
    .updateTable("iam_temporary_access")
    .set({ revoked_at: new Date().toISOString() })
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", localUserId)
    .where("used_at", "is", null)
    .where("revoked_at", "is", null)
    .execute();
}
