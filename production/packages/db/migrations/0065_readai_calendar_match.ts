import { sql, type Kysely } from "kysely";

/**
 * Fase 10 do doc 14 (D34, §8.2) — fecha o §4.3 item 48: o matching automático do Read.ai
 * previa "domínio de e-mail, evento de calendário, participante cadastrado", mas só o
 * domínio foi implementado — `calendar_events` não tinha vínculo nenhum com `companies`/
 * `opportunities`. Esta migration adiciona esse vínculo e o espaço para o Read.ai gravar
 * o `calendarEventId` que já recebia no payload e descartava.
 *
 * --- `calendar_events.opportunity_id`/`company_id` ------------------------------------------
 * Vínculo EXPLÍCITO, definido pelo usuário via `PATCH /calendar-events/:id` (nunca inferido
 * automaticamente do conteúdo do evento — `calendar_events` continua sendo o espelho puro da
 * agenda externa, migration 0020, "pode importar qualquer coisa: bloqueio de agenda, evento
 * pessoal, feriado"). `company_id` é sempre derivado de `opportunity_id` pela API (nunca
 * setado independente nesta fase — vincular só a empresa, sem oportunidade específica, ficou
 * fora de escopo, registrado no fechamento da Fase 10) — por isso o CHECK
 * `opportunity_requires_company`: nunca existe `opportunity_id` sem `company_id`, mas o
 * inverso não é garantido pelo banco (a coluna existe para a leitura/matching, não para uma
 * segunda forma de vínculo).
 *
 * --- `readai_meetings.calendar_event_id` -----------------------------------------------------
 * O `calendarEventId` do payload do Read.ai (id do evento no Google/Microsoft, mesmo espaço
 * de `calendar_events.external_id`) — hoje parseado (`read-ai-webhook-payload.ts`) e
 * descartado antes de persistir. Guardá-lo é o que permite ao `processReadAiMeetingActivity`
 * (`infra/temporal/src/activities.ts`) casar por `external_id` ANTES de tentar domínio de
 * e-mail — critério mais preciso porque é um vínculo que o usuário fez de propósito, não uma
 * inferência de "único domínio, única oportunidade aberta".
 *
 * `match_method` ganha o valor novo `'automatico_evento_calendario'` no CHECK — o valor
 * `'automatico_dominio_e_oportunidade_unica'` (migration 0058) continua existindo para o
 * fallback.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table calendar_events add column company_id uuid references companies(id) on delete set null`.execute(
    db,
  );
  await sql`alter table calendar_events add column opportunity_id uuid references opportunities(id) on delete set null`.execute(
    db,
  );
  await sql`
    alter table calendar_events add constraint calendar_events_opportunity_requires_company_check
    check (opportunity_id is null or company_id is not null)
  `.execute(db);

  // Lookup do matching automático: `processReadAiMeetingActivity` busca por `external_id`
  // dentro da organização já resolvida pelo `withTenant()` (RLS cobre o isolamento; este
  // índice só acelera a busca) — mesmo padrão de `calendar_events_org_starts_at_idx`
  // (migration 0020).
  await db.schema
    .createIndex("calendar_events_org_external_id_idx")
    .on("calendar_events")
    .columns(["organization_id", "external_id"])
    .where("external_id", "is not", null)
    .execute();

  await sql`alter table readai_meetings add column calendar_event_id text`.execute(db);

  await sql`alter table readai_meetings drop constraint readai_meetings_match_method_check`.execute(
    db,
  );
  await sql`
    alter table readai_meetings add constraint readai_meetings_match_method_check
    check (match_method is null or match_method in ('automatico_evento_calendario','automatico_dominio_e_oportunidade_unica','manual'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table readai_meetings drop constraint readai_meetings_match_method_check`.execute(
    db,
  );
  await sql`
    alter table readai_meetings add constraint readai_meetings_match_method_check
    check (match_method is null or match_method in ('automatico_dominio_e_oportunidade_unica','manual'))
  `.execute(db);
  await sql`alter table readai_meetings drop column calendar_event_id`.execute(db);

  await db.schema.dropIndex("calendar_events_org_external_id_idx").execute();
  await sql`alter table calendar_events drop constraint calendar_events_opportunity_requires_company_check`.execute(
    db,
  );
  await sql`alter table calendar_events drop column opportunity_id`.execute(db);
  await sql`alter table calendar_events drop column company_id`.execute(db);
}
