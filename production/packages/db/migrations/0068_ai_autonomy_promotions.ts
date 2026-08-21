import { sql, type Kysely } from "kysely";

/**
 * Fase 0 do doc 20 ("Fundação de autonomia") — o dado que faltava para promover autonomia por
 * medição em vez de por opinião. Duas coisas, e a separação entre elas é o ponto:
 *
 * 1. **`ai_autonomy_promotions`** — a TRILHA da decisão. Cada linha é uma decisão real do dono
 *    sobre um `actionType` (`aprovada` ou `recusada`), com a evidência numérica congelada no
 *    momento em que ele decidiu. Sem isto, "por que este tipo de ação virou automático?" só
 *    teria como resposta a taxa de HOJE — que já mudou desde então, e que não é a que
 *    sustentou a decisão. A D03 diz que a promoção é proposta ao dono e aplicada com o aval
 *    dele; uma decisão sem o número que a fundamentou é um aval que ninguém consegue revisar
 *    depois.
 *
 * 2. **`ai_agent_settings.auto_action_types`** — o ESTADO efetivo, que é o que o produto
 *    consulta em runtime para saber se uma ação passa por aprovação ou executa direto.
 *
 * **Por que o estado é uma lista de `actionType` dentro da linha do agente, e não um
 * `autonomy_level` novo.** `autonomy_level` é por agente, e a granularidade real da autonomia
 * não é o agente: o agente Reuniões sozinho propõe `sync_meeting_to_crm` (composto, com quatro
 * sub-ações) e `create_meeting_action_items`, e o agente Qualidade do CRM propõe `create_task`
 * (cujo desfazer reverte de fato) junto de `update_lead_field` (cujo desfazer, medido em
 * 21/08/2026, recusa 39 de 39 entradas reais por falta do valor anterior). Promover o AGENTE
 * promoveria os dois de uma vez, e o segundo não passou por limiar nenhum. `autonomy_level`
 * continua existindo e continua sendo o nível base do agente — esta coluna não o substitui nem
 * o altera, ela recorta por tipo de ação o que aquele nível permitiria em bloco.
 *
 * Default `'[]'`: nenhuma organização existente ganha comportamento automático por causa desta
 * migration. A Fase 0 é a única do programa que não automatiza nada por si (§4 do doc 20), e
 * um default diferente de vazio contradiria isso no primeiro `migrate:up`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("ai_agent_settings")
    .addColumn("auto_action_types", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();

  await db.schema
    .createTable("ai_autonomy_promotions")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("action_type", "text", (c) => c.notNull())
    .addColumn("state", "text", (c) => c.notNull())
    /** Nota livre do dono — "aprovo, mas revisar em 30 dias" é informação que a taxa não carrega. */
    .addColumn("note", "text")
    /**
     * A medição no instante da decisão (limiar vigente + linha de aceitação daquele
     * `actionType`). Congelada de propósito: é a prova do que ele viu, não um ponteiro para um
     * número que continua se movendo.
     */
    .addColumn("evidence", "jsonb", (c) => c.notNull())
    .addColumn("decided_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("decided_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table ai_autonomy_promotions add constraint ai_autonomy_promotions_state_check check (state in ('proposta','aprovada','recusada'))`.execute(
    db,
  );

  // A leitura real é sempre "a decisão mais recente por actionType nesta organização".
  await db.schema
    .createIndex("ai_autonomy_promotions_org_action_idx")
    .on("ai_autonomy_promotions")
    .columns(["organization_id", "action_type", "created_at"])
    .execute();

  await sql`alter table ai_autonomy_promotions enable row level security`.execute(db);
  await sql`alter table ai_autonomy_promotions force row level security`.execute(db);
  await sql`create policy ai_autonomy_promotions_select on ai_autonomy_promotions for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_autonomy_promotions_insert on ai_autonomy_promotions for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_autonomy_promotions_update on ai_autonomy_promotions for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_autonomy_promotions_delete on ai_autonomy_promotions for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_autonomy_promotions to cmcrm_app`.execute(
    db,
  );

  /**
   * Trilha de auditoria pela mesma via das demais tabelas de governança. `evidence` fica FORA
   * do `changes` do `audit_log` de propósito: ela já está preservada, íntegra, na própria linha
   * (é imutável por natureza — a evidência do momento da decisão), e duplicá-la a cada
   * INSERT/UPDATE inflaria o `audit_log` com o mesmo blob sem acrescentar informação nenhuma.
   */
  await sql`
    create or replace function audit_log_capture_ai_autonomy_promotions() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object(
          'old', case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'evidence') end,
          'new', case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'evidence') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger ai_autonomy_promotions_audit
      after insert or update or delete on ai_autonomy_promotions
      for each row execute function audit_log_capture_ai_autonomy_promotions()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists ai_autonomy_promotions_audit on ai_autonomy_promotions`.execute(
    db,
  );
  await sql`drop function if exists audit_log_capture_ai_autonomy_promotions()`.execute(db);
  await db.schema.dropTable("ai_autonomy_promotions").execute();
  await db.schema.alterTable("ai_agent_settings").dropColumn("auto_action_types").execute();
}
