import { Kysely, sql } from "kysely";

/**
 * CRM-V (dono, 07/12/2026, "Cada um no seu papel") — a agenda é visível só ao DONO do evento e
 * aos PARTICIPANTES. O modelo não tinha participante: `calendar_events` só guardava
 * `owner_user_id`. Entra a coluna `attendee_user_ids uuid[]` (usuários da organização).
 *
 * ## Entrada -> processo -> saida
 * 1. O dono informa `attendeeUserIds` ao criar/editar o evento (a API valida que são usuários
 *    da organização). Eventos sincronizados do Google/Microsoft entram com a lista vazia: o
 *    sync não traz convidados para usuários do CRM.
 * 2. A leitura filtra por `owner_user_id = viewer or attendee_user_ids @> {viewer}`.
 * 3. Sem tabela nova: a RLS, o export e a retenção de `calendar_events` já cobrem a coluna.
 *
 * ## Reversao
 * `down()` remove a coluna; os convites se perdem, o dono continua vendo o evento.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table calendar_events add column attendee_user_ids uuid[] not null default '{}'::uuid[]`.execute(
    db,
  );
  await sql`create index calendar_events_attendees_idx on calendar_events using gin (attendee_user_ids)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index calendar_events_attendees_idx`.execute(db);
  await sql`alter table calendar_events drop column attendee_user_ids`.execute(db);
}
