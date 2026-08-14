import { Kysely, sql } from "kysely";

/**
 * Fase 4 do doc 14 — **Médio M4 da revisão de segurança**: o ledger de auditoria não precisa do
 * conteúdo dos campos enriquecidos, e guardá-lo cria um problema de LGPD sem saída.
 *
 * --- O problema ------------------------------------------------------------------------------
 * A migration 0050 anexou o trigger genérico `audit_log_capture()` a
 * `company_enrichment_fields`. Ele grava `to_jsonb(old)` e `to_jsonb(new)` inteiros — ou seja,
 * **a cada execução de enriquecimento**, o `value` de cada campo é copiado para `audit_log`.
 *
 * Entre esses campos está `partners`: o quadro societário, com nome, qualificação, CPF (mascarado
 * pela fonte) e representante legal de pessoas que **não são registros de `people`**. Também
 * `registryEmail`, `publicEmails` e `phones` da empresa.
 *
 * Três coisas se somam e viram um problema real:
 *   1. `audit_log` é **imutável** para `cmcrm_app` (migration 0013) — só a role `cmcrm_retention`
 *      tem DELETE;
 *   2. `audit_log` **está** em `EXPORTED_TABLES`, então esse dado sai do perímetro no export;
 *   3. `PrivacyService.anonymizePerson` cobre `people`, e um sócio não é uma linha de `people` —
 *      nenhum caminho de direito ao esquecimento o alcança.
 *
 * Resultado: dado pessoal de terceiro, replicado a cada re-enriquecimento, num ledger de onde não
 * se remove. Um re-enriquecimento semanal multiplica isso indefinidamente.
 *
 * --- A correção -------------------------------------------------------------------------------
 * A pergunta que a auditoria desta tabela precisa responder é **"quem marcou este campo como
 * editado à mão, e quando"** — não "qual era o valor". Para isso bastam `field_key`, `source`,
 * `is_manual` e `enrichment_run_id`. O `value`, o `suggested_value` e o `source_detail` saem da
 * projeção.
 *
 * Mesmo padrão já usado por `audit_log_capture_integration_settings` (0044) e por
 * `ai_credentials` (0040), onde a projeção remove o segredo. A diferença aqui é o motivo: lá é
 * segredo, aqui é dado pessoal de terceiro.
 *
 * ⚠ **O histórico já gravado não é apagado por esta migration.** Apagar linha de `audit_log`
 * exige a role `cmcrm_retention` e é operação de expurgo, não de schema — e no ambiente de
 * desenvolvimento onde a Fase 4 rodou o dado é público (Magazine Luiza). Em instalação que já
 * tenha rodado a 0050 com dado real, a limpeza do passado é passo de operação, com a mesma role
 * que a varredura de retenção usa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function audit_log_capture_company_enrichment_fields() returns trigger as $$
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
          'old', case when tg_op = 'INSERT' then null else
            (to_jsonb(old) - 'value' - 'suggested_value' - 'source_detail') end,
          'new', case when tg_op = 'DELETE' then null else
            (to_jsonb(new) - 'value' - 'suggested_value' - 'source_detail') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop trigger if exists company_enrichment_fields_audit on company_enrichment_fields`.execute(
    db,
  );
  await sql`
    create trigger company_enrichment_fields_audit
      after insert or update or delete on company_enrichment_fields
      for each row execute function audit_log_capture_company_enrichment_fields()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists company_enrichment_fields_audit on company_enrichment_fields`.execute(
    db,
  );
  await sql`
    create trigger company_enrichment_fields_audit
      after insert or update or delete on company_enrichment_fields
      for each row execute function audit_log_capture()
  `.execute(db);
  await sql`drop function if exists audit_log_capture_company_enrichment_fields()`.execute(db);
}
