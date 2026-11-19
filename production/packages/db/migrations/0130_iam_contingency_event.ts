import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, C-3 (19/11/2026) — `iam_contingency_event`: o que a reconciliação P06 envia.
 * Fontes: CMIaM `docs/02-contingencia.md` §12 e §13; `docs/03-api-de-maquina.md` §1.2 (P06).
 *
 * UMA linha por login pelo verificador de contingência (C-2a), gravada na MESMA transação da
 * evidência (`iam_availability_evidence`). A chave é (`organization_id`, `contingency_event_id`):
 * o `contingency_event_id` é o `item_ref` de P06 e o mesmo id que `user_sessions.contingency_event_id`
 * carrega, então o evento nunca existe duas vezes e a sessão limitada se acha por ele.
 *
 *  - `identity_epoch`: a época com que o produto AUTORIZOU o login (a do verificador usado). O CMIaM
 *    responde `revoke_session` se ela for menor que a vigente (doc 02 §12).
 *  - `outcome`: o que o produto registrou localmente (`success`); vai no item de P06.
 *  - `retry_count`: quantas vezes o CMIaM respondeu `retry`. Entra na `idempotency_key` do lote:
 *    o CMIaM guarda a resposta por chave, então reenviar um `retry` com a mesma chave devolveria o
 *    mesmo `retry` para sempre; já o reenvio por falha de rede repete a chave e os mesmos bytes.
 *  - `reconcile_outcome` e `reconciled_at`: a confirmação do CMIaM (`accepted`, `revoke_session`,
 *    `code_consumed`, `deactivation_applied` ou `rejected`). Os dois nascem juntos; sem eles o item
 *    segue pendente e `RECOVERING` não sai. O evento NUNCA é apagado: `rejected` mantém o registro
 *    local (doc 02 §12).
 *  - `alerted_at`: carimbo do alerta de pendência acima de 24 h (um por evento).
 *
 * Só id, código e época: nunca senha, `h`, e-mail nem nome.
 */
const KINDS = [
  "login_success",
  "login_failure_summary",
  "contingency_code_used",
  "grant_issued",
  "grant_used",
  "local_deactivation",
  "state_transition",
] as const;
const CONFIRMADOS = [
  "accepted",
  "revoke_session",
  "code_consumed",
  "deactivation_applied",
  "rejected",
] as const;
const lista = (valores: readonly string[]) => sql.join(valores.map((v) => sql.lit(v)));

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("iam_contingency_event")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("contingency_event_id", "uuid", (c) => c.notNull())
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("kind", "text", (c) => c.notNull().defaultTo("login_success"))
    .addColumn("identity_epoch", "bigint", (c) => c.notNull())
    .addColumn("evidence_id", "uuid", (c) =>
      c.references("iam_availability_evidence.evidence_id").onDelete("set null"),
    )
    .addColumn("occurred_at", "timestamptz", (c) => c.notNull())
    .addColumn("outcome", "text", (c) => c.notNull().defaultTo("success"))
    .addColumn("retry_count", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("reconcile_outcome", "text")
    .addColumn("reconciled_at", "timestamptz")
    .addColumn("alerted_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_contingency_event_pkey", [
      "organization_id",
      "contingency_event_id",
    ])
    .addCheckConstraint("iam_contingency_event_kind_check", sql`kind in (${lista(KINDS)})`)
    .addCheckConstraint("iam_contingency_event_epoch_check", sql`identity_epoch >= 1`)
    .addCheckConstraint(
      "iam_contingency_event_outcome_check",
      sql`outcome <> '' and length(outcome) <= 64`,
    )
    .addCheckConstraint("iam_contingency_event_retry_check", sql`retry_count >= 0`)
    .addCheckConstraint(
      "iam_contingency_event_confirmation_check",
      sql`(reconcile_outcome is null and reconciled_at is null)
          or (reconcile_outcome in (${lista(CONFIRMADOS)}) and reconciled_at is not null)`,
    )
    .execute();
  await sql`create index iam_contingency_event_pending_idx on iam_contingency_event (organization_id, occurred_at, contingency_event_id) where reconciled_at is null`.execute(
    db,
  );
  await sql`create index iam_contingency_event_user_idx on iam_contingency_event (organization_id, local_user_id)`.execute(
    db,
  );

  await sql`alter table iam_contingency_event enable row level security`.execute(db);
  await sql`alter table iam_contingency_event force row level security`.execute(db);
  await sql`create policy iam_contingency_event_select on iam_contingency_event for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_contingency_event_insert on iam_contingency_event for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_contingency_event_update on iam_contingency_event for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Sem DELETE: o evento fica guardado, também depois da confirmação, como trilha da contingência.
  await sql`grant select, insert, update on iam_contingency_event to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("iam_contingency_event").ifExists().execute();
}
