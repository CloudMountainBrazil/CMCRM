import { sql, type Kysely } from "kysely";

/**
 * F4 do CMIaM, C2 (19/11/2026) — `iam_handover_parked`: POR QUE um tipo de item ficou com a conta
 * desligada por R06 (CMIaM `docs/03-api-de-maquina.md`, R06 e R09).
 *
 * Os itens em si NÃO são copiados para cá: a verdade está nas colunas de dono (`companies.owner_user_id`,
 * `proposals.responsible_user_id`, ...), e R09 as lê ao vivo. Esta tabela guarda só o motivo, por
 * (conta, tipo de item): `no_target` (R06 sem destino), `target_invalid` (destino inativo, de outra
 * organização, igual à origem ou sem capacidade para o item) ou `transfer_error` (o tipo falhou e o
 * savepoint o desfez). Sem linha, o item parado vale `no_target`. Repetir R06 com nova chave reescreve
 * ou apaga a linha; uma conta só tem item parado enquanto alguma coluna ainda aponta para ela.
 *
 * Só ids e códigos: nada de nome, e-mail nem conteúdo de negócio.
 */
const TIPOS = [
  "company_owner",
  "person_owner",
  "opportunity_owner",
  "opportunity_presales",
  "lead_owner",
  "task_assignee",
  "communication_assignee",
  "team_manager",
  "proposal_responsible",
  "economic_group_responsible",
  "presales_cancellation_approver",
  "crm_owner",
  "ai_schedule_owner",
] as const;
const MOTIVOS = ["no_target", "target_invalid", "item_not_transferable", "transfer_error"] as const;
const lista = (valores: readonly string[]) => sql.join(valores.map((v) => sql.lit(v)));

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("iam_handover_parked")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("item_type", "text", (c) => c.notNull())
    .addColumn("parked_reason", "text", (c) => c.notNull())
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_handover_parked_pkey", [
      "organization_id",
      "local_user_id",
      "item_type",
    ])
    .addCheckConstraint("iam_handover_parked_type_check", sql`item_type in (${lista(TIPOS)})`)
    .addCheckConstraint(
      "iam_handover_parked_reason_check",
      sql`parked_reason in (${lista(MOTIVOS)})`,
    )
    .execute();

  await sql`alter table iam_handover_parked enable row level security`.execute(db);
  await sql`alter table iam_handover_parked force row level security`.execute(db);
  await sql`create policy iam_handover_parked_select on iam_handover_parked for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_handover_parked_insert on iam_handover_parked for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_handover_parked_update on iam_handover_parked for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_handover_parked_delete on iam_handover_parked for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on iam_handover_parked to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("iam_handover_parked").ifExists().execute();
}
