import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { verifierOpen } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { lerEstadoDaLigacao } from "../cmiam-login/cmiam-link-state.js";
import type { CmiamContingencyGate } from "./contingency-gate.js";

/**
 * F3 do CMIaM, C-1 — o `CmiamContingencyGate` real: o que o verificador de contingência (C-2a)
 * pergunta sobre a ligação e sobre a pessoa.
 *
 *  - `verifierOpen`: lê `iam_link_state` e aplica a tabela do doc 02 §3.3 pelo SDK (`verifierOpen`):
 *    aberto só em `CONTINGENCY`, `DECLARED` e `SERVICE_REFUSED`; `ANOMALY` NUNCA abre. Linha ausente
 *    é `NORMAL` (fechado). Valor de `state` inválido ou erro de banco LANÇAM: o login falha fechado.
 *  - `refusalActive`: há linha aberta (`cleared_at` nulo) em `iam_refusal_ledger` para a conta, a
 *    menos que uma prova válida posterior já tenha subido `last_known_epoch` acima da época da
 *    recusa (doc 02 §5: "a recusa sai por `refusal_cleared` ou por prova válida com
 *    `identity_epoch` maior"). O administrador local não remove recusa.
 *  - `registerLogin`: grava a evidência do login de contingência (`iam_availability_evidence`, doc
 *    02 §3.5) e o evento para a reconciliação P06 (`iam_contingency_event`, migration 0130, C-3), com
 *    a época do verificador usado, e devolve o `contingency_event_id` que vira
 *    `user_sessions.contingency_event_id`.
 */
@Injectable()
export class ContingenciaPelaLigacao implements CmiamContingencyGate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async verifierOpen(organizationId: string): Promise<boolean> {
    return verifierOpen(await lerEstadoDaLigacao(this.db, organizationId));
  }

  async refusalActive(organizationId: string, localUserId: string): Promise<boolean> {
    const r = await withTenant(this.db, { organizationId }, (trx) =>
      sql<{ um: number }>`
        select 1 as um
          from iam_refusal_ledger r
          left join iam_account_link l
            on l.organization_id = r.organization_id and l.local_user_id = r.local_user_id
         where r.organization_id = ${organizationId}
           and r.local_user_id = ${localUserId}
           and r.cleared_at is null
           and r.identity_epoch >= coalesce(l.last_known_epoch, 0)
         limit 1
      `.execute(trx),
    );
    return r.rows.length > 0;
  }

  async registerLogin(
    organizationId: string,
    localUserId: string,
    identityEpoch: string | number | bigint,
  ): Promise<string> {
    const estado = await lerEstadoDaLigacao(this.db, organizationId);
    const eventId = randomUUID();
    // Evidência e evento na MESMA transação: nunca um sem o outro. `occurred_at` em milissegundos,
    // para o instante que P06 envia ser o mesmo que o banco guarda.
    await withTenant(
      this.db,
      { organizationId, actorService: "cmiam-contingency" },
      async (trx) => {
        const evidencia = await trx
          .insertInto("iam_availability_evidence")
          .values({
            organization_id: organizationId,
            class: null,
            reason: "contingency_login",
            state_from: estado,
            state_to: estado,
            failure_count: 0,
          })
          .returning("evidence_id")
          .executeTakeFirstOrThrow();
        await trx
          .insertInto("iam_contingency_event")
          .values({
            organization_id: organizationId,
            contingency_event_id: eventId,
            local_user_id: localUserId,
            kind: "login_success",
            identity_epoch: identityEpoch.toString(),
            evidence_id: evidencia.evidence_id,
            occurred_at: new Date().toISOString(),
            outcome: "success",
          })
          .execute();
      },
    );
    return eventId;
  }
}
