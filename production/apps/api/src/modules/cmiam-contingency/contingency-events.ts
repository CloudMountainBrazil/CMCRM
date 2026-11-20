import { randomUUID } from "node:crypto";
import type { LinkState } from "@cmiam/product-sdk";
import type { Transaction } from "kysely";
import type { Database } from "db";

export type TipoDeEventoGravado =
  "login_success" | "contingency_code_used" | "grant_issued" | "grant_used";

/**
 * F4 do CMIaM, C6 — grava UM `iam_contingency_event` (o item que P06 envia) na transação de quem o
 * causou. É o único ponto que cria a linha: o login pelo verificador (`login_success`), o consumo de
 * código (`contingency_code_used`, sempre com `code_id`) e a liberação (`grant_issued` quando o
 * `grant_code` nasce, `grant_used` no uso).
 *
 * `estado` (o estado da ligação lido ANTES da transação) pede também a evidência de disponibilidade
 * (doc 02 §3.5), referenciada por todo login de contingência; `grant_issued` não é login e vai sem ela.
 * Só ids, época e código curto: nunca senha, `h`, e-mail nem nome.
 */
export async function gravarEventoDeContingencia(
  trx: Transaction<Database>,
  evento: {
    organizationId: string;
    localUserId: string;
    kind: TipoDeEventoGravado;
    identityEpoch: string | number | bigint;
    codeId?: string | null;
    estado?: LinkState | null;
  },
): Promise<string> {
  const eventId = randomUUID();
  let evidenceId: string | null = null;
  if (evento.estado) {
    const evidencia = await trx
      .insertInto("iam_availability_evidence")
      .values({
        organization_id: evento.organizationId,
        class: null,
        reason:
          evento.kind === "login_success" ? "contingency_login" : `contingency_${evento.kind}`,
        state_from: evento.estado,
        state_to: evento.estado,
        failure_count: 0,
      })
      .returning("evidence_id")
      .executeTakeFirstOrThrow();
    evidenceId = evidencia.evidence_id;
  }
  await trx
    .insertInto("iam_contingency_event")
    .values({
      organization_id: evento.organizationId,
      contingency_event_id: eventId,
      local_user_id: evento.localUserId,
      kind: evento.kind,
      identity_epoch: evento.identityEpoch.toString(),
      evidence_id: evidenceId,
      // Milissegundos: o instante que P06 envia é o mesmo que o banco guarda.
      occurred_at: new Date().toISOString(),
      outcome: "success",
      code_id: evento.codeId ?? null,
    })
    .execute();
  return eventId;
}
