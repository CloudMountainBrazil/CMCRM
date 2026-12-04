import { Kysely, sql } from "kysely";

const OMITIDO = "[omitido]";

/**
 * AUD14 (03/12/2026, decisão do dono "Sim, estender") — fecha o texto livre que o AUD12 deixou fora.
 *
 * ## Entrada → processo → saída
 * O vendedor digita texto livre (notas de atividade, descrição de tarefa e de oportunidade...). A
 * auditoria gravava esse texto no `audit_log` (`to_jsonb(old/new)`), então varrer só a tabela de
 * negócio deixava o valor antigo no ledger. Esta migration faz três coisas:
 *
 * 1. **Auditoria omite o VALOR** (como a 0139): nova função de trigger `audit_log_capture_omit()`,
 *    igual a `audit_log_capture()` mas troca por `"[omitido]"` as colunas passadas em `TG_ARGV`.
 *    Os triggers de `activities.notes`, `tasks.description`, `opportunities.description`,
 *    `economic_groups.notes`, `economic_group_key_people.note`, `people.notes`,
 *    `companies.last_interaction_summary` e `data_subject_requests.subject_label/notes` passam a
 *    usá-la (o evento do trigger é preservado, lido de `pg_get_triggerdef`). Quem, quando, id,
 *    operação e as demais colunas continuam. O histórico já gravado recebe o mesmo marcador.
 *    O `audit_log_guard_update` (0141) é desligado só durante esta transação para o UPDATE
 *    histórico e religado ao final.
 * 2. **Nome do titular fora do pedido**: `data_subject_requests.subject_label` vira `[removido]` nos
 *    pedidos de esquecimento já concluídos (a aplicação passa a gravar `[removido]` ao concluir).
 * 3. **`opportunity_value_trail.note`** é só-inserção (`cmcrm_app` não tem UPDATE). A varredura da
 *    eliminação (app) calcula o texto novo e o enfileira em `erasure_value_trail_scrub`; o worker
 *    (role `cmcrm_retention`, a única com `UPDATE (note)`) aplica e esvazia a fila. O texto não
 *    passa pelo Temporal (o histórico dele não é criptografado): só pelo banco.
 *
 * ## Reversão
 * `down()` devolve os triggers ao `audit_log_capture()`, remove a função, a fila e os privilégios.
 * O valor omitido no histórico e o `[removido]` não voltam (era o objetivo).
 */

const OMITIR: ReadonlyArray<{ tabela: string; colunas: readonly string[] }> = [
  { tabela: "activities", colunas: ["notes"] },
  { tabela: "tasks", colunas: ["description"] },
  { tabela: "opportunities", colunas: ["description"] },
  { tabela: "economic_groups", colunas: ["notes"] },
  { tabela: "economic_group_key_people", colunas: ["note"] },
  { tabela: "people", colunas: ["notes"] },
  { tabela: "companies", colunas: ["last_interaction_summary"] },
  { tabela: "data_subject_requests", colunas: ["subject_label", "notes"] },
];

const lista = (cols: readonly string[]): string => cols.map((c) => `'${c}'`).join(", ");
const arr = (cols: readonly string[]): string => `array[${lista(cols)}]`;

async function trocaFuncaoDosTriggers(
  db: Kysely<unknown>,
  de: RegExp,
  para: (colunas: readonly string[]) => string,
): Promise<void> {
  for (const { tabela, colunas } of OMITIR) {
    const r = await sql<{ tgname: string; def: string }>`
      select tgname, pg_get_triggerdef(oid) as def from pg_trigger
      where tgrelid = ${tabela}::regclass and not tgisinternal
        and (tgfoid = 'audit_log_capture()'::regprocedure
             or tgfoid::regproc::text in ('audit_log_capture_omit'))
    `.execute(db);
    if (r.rows.length !== 1) {
      throw new Error(
        `AUD14: esperava 1 trigger de auditoria em ${tabela}, achei ${r.rows.length}`,
      );
    }
    const { tgname, def } = r.rows[0]!;
    if (!de.test(def)) throw new Error(`AUD14: trigger ${tgname} fora do padrão: ${def}`);
    await sql.raw(`drop trigger ${tgname} on ${tabela}`).execute(db);
    await sql.raw(def.replace(de, para(colunas))).execute(db);
  }
}

export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. função genérica que omite as colunas de TG_ARGV (usa audit_omitir_pessoais, da 0139)
  await sql`
    create or replace function audit_log_capture_omit() returns trigger as $$
    declare
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
      v_actor_service text;
    begin
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      v_actor_service := nullif(current_setting('app.current_actor_service', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id, actor_service)
      values (
        coalesce(new.organization_id, old.organization_id),
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object(
          'old', case when tg_op = 'INSERT' then null else audit_omitir_pessoais(to_jsonb(old), tg_argv) end,
          'new', case when tg_op = 'DELETE' then null else audit_omitir_pessoais(to_jsonb(new), tg_argv) end)
          || audit_actor_context(),
        v_request_id,
        v_trace_id,
        v_actor_service
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await trocaFuncaoDosTriggers(
    db,
    /audit_log_capture\(\)/,
    (c) => `audit_log_capture_omit(${lista(c)})`,
  );

  // 2. histórico: troca o valor já gravado, sem apagar a linha. O guard da 0141 só deixa a role
  //    de retenção; desligado só nesta transação.
  await sql`alter table audit_log disable trigger audit_log_guard_update`.execute(db);
  await sql`grant update on audit_log to current_user`.execute(db);
  await sql`
    create policy audit_log_migration_0142_omit on audit_log
    for update to current_user using (true) with check (true)
  `.execute(db);
  for (const { tabela, colunas } of OMITIR) {
    const diferente = (lado: string, c: string): string =>
      `coalesce(changes->'${lado}'->>'${c}', '${OMITIDO}') <> '${OMITIDO}'`;
    const temValor = colunas
      .map((c) => `(${diferente("old", c)} or ${diferente("new", c)})`)
      .join(" or ");
    await sql
      .raw(
        `update audit_log
         set changes = jsonb_set(
           jsonb_set(changes, '{old}', coalesce(audit_omitir_pessoais(changes->'old', ${arr(colunas)}), 'null'::jsonb), true),
           '{new}', coalesce(audit_omitir_pessoais(changes->'new', ${arr(colunas)}), 'null'::jsonb), true)
         where entity_table = '${tabela}' and (${temValor})`,
      )
      .execute(db);
  }
  await sql`drop policy if exists audit_log_migration_0142_omit on audit_log`.execute(db);
  await sql`revoke update on audit_log from current_user`.execute(db);
  await sql`alter table audit_log enable trigger audit_log_guard_update`.execute(db);

  // 3. nome do titular fora do pedido de esquecimento já concluído
  await sql`alter table data_subject_requests disable trigger user`.execute(db);
  await sql`
    create policy data_subject_requests_migration_0142 on data_subject_requests
    for update to current_user using (true) with check (true)
  `.execute(db);
  await sql`
    update data_subject_requests set subject_label = '[removido]'
    where kind = 'esquecimento' and status = 'concluido' and subject_label <> '[removido]'
  `.execute(db);
  await sql`drop policy if exists data_subject_requests_migration_0142 on data_subject_requests`.execute(
    db,
  );
  await sql`alter table data_subject_requests enable trigger user`.execute(db);

  // 4. fila da varredura de opportunity_value_trail.note (aplicada pelo worker, role de retenção)
  await sql`
    create table erasure_value_trail_scrub (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      trail_id uuid not null references opportunity_value_trail(id) on delete cascade,
      new_note text not null,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index erasure_value_trail_scrub_org_idx on erasure_value_trail_scrub (organization_id)`.execute(
    db,
  );
  await sql`alter table erasure_value_trail_scrub enable row level security`.execute(db);
  await sql`alter table erasure_value_trail_scrub force row level security`.execute(db);
  await sql`
    create policy erasure_value_trail_scrub_app_select on erasure_value_trail_scrub for select
    to cmcrm_app, cmcrm_retention using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy erasure_value_trail_scrub_app_insert on erasure_value_trail_scrub for insert
    to cmcrm_app with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy erasure_value_trail_scrub_retention_delete on erasure_value_trail_scrub for delete
    to cmcrm_retention using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert on erasure_value_trail_scrub to cmcrm_app`.execute(db);
  await sql`grant select, delete on erasure_value_trail_scrub to cmcrm_retention`.execute(db);

  // só a retenção altera o texto da trilha de valor, e só a coluna note
  await sql`grant select (id, organization_id, note) on opportunity_value_trail to cmcrm_retention`.execute(
    db,
  );
  await sql`grant update (note) on opportunity_value_trail to cmcrm_retention`.execute(db);
  await sql`
    create policy opportunity_value_trail_retention_update on opportunity_value_trail
    for update to cmcrm_retention
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists opportunity_value_trail_retention_update on opportunity_value_trail`.execute(
    db,
  );
  await sql`revoke update (note) on opportunity_value_trail from cmcrm_retention`.execute(db);
  await sql`revoke select (id, organization_id, note) on opportunity_value_trail from cmcrm_retention`.execute(
    db,
  );
  await sql`drop table if exists erasure_value_trail_scrub`.execute(db);
  await trocaFuncaoDosTriggers(db, /audit_log_capture_omit\('[^)]*\)/, () => "audit_log_capture()");
  await sql`drop function if exists audit_log_capture_omit()`.execute(db);
}
