import { Kysely, sql } from "kysely";

/**
 * CRM-AUDIT48b (09/12/2026, decisão do dono EXT-CRM-08 "Todas as 48") — as 55 tabelas de tenant que
 * ainda não deixavam linha em `audit_log` passam a gravar. Análise completa, riscos e volume em
 * `docs/tecnico/auditoria-48-analise.md` e `docs/tecnico/auditoria.md`.
 *
 * ## Como o gatilho é seguro (o que a análise apontou como bloqueio)
 * 1. **`audit_log_capture_ext()` é SECURITY DEFINER**, com dono = quem roda a migration (o dono de
 *    `audit_log`), `SET search_path = pg_catalog, public` e SEM SQL dinâmico: só `to_jsonb(...) -
 *    text[]` sobre argumentos fixos do `create trigger` (`TG_ARGV`), nunca dado da linha. O INSERT
 *    em `audit_log` roda com o privilégio do dono, então quem escreve a linha (`cmcrm_retention`,
 *    `cmcrm_iam_admin`...) NÃO precisa de INSERT em `audit_log`: a purga LGPD e a retenção passam.
 *    Como o dono está sob FORCE RLS, a migration cria uma policy de INSERT só para o dono
 *    (`audit_log_owner_definer_insert`, exige `organization_id` não nulo). A guarda 0149 do
 *    `audit_log` (DELETE/TRUNCATE/UPDATE) NÃO muda.
 * 2. **Tenant vem da LINHA**, não do contexto (`current_org_id()`): escrita fora de tenant (login,
 *    backchannel do CMIaM) nunca falha por RLS. Linha sem `organization_id` NÃO é auditada (e a
 *    transação segue): hoje nenhuma das 55 tem `organization_id` nulo (todas NOT NULL), a regra é
 *    cinto e suspensório.
 * 3. **`iam_*` sem coluna `id`** (14 tabelas, chave composta/texto): `entity_id` sintético e estável
 *    = UUID v5 (SHA-1) de `tabela || 0x1F || chave1 || 0x1F || chave2 ...` no namespace fixo
 *    `NAMESPACE_ENTIDADE_SINTETICA`. O id não revela a chave (SHA-1, de uma via). Função
 *    `audit_synthetic_entity_id(tabela, chaves[])` usa `digest(..., 'sha1')` da extensão pgcrypto
 *    (confiável; criada aqui se faltar e removida no `down` só se esta migration a criou).
 * 4. **Colunas sensíveis** (`COLUNAS_OMITIDAS`, constante única): saem de `changes` (a chave some,
 *    nunca o valor). Numa mudança que toca coluna omitida, `changes.omitted_columns` lista só os
 *    NOMES dessas colunas, para a trilha dizer "a credencial mudou" sem dizer a credencial.
 * 5. **Volume**: as 5 tabelas de alto volume (`SLIM`) gravam, no UPDATE, só as colunas que mudaram
 *    (e nada quando nada mudou); INSERT/DELETE gravam a linha sem as colunas omitidas (nunca
 *    `embedding`/conteúdo).
 *
 * Não toca senha de role. Reversível: `down()` remove só os gatilhos e as funções desta migration,
 * a policy do dono e, se a criou, a extensão pgcrypto. Nada do que já está em `audit_log` é tocado.
 */

/** Namespace UUID fixo do `entity_id` sintético (documentado em docs/tecnico/auditoria.md). */
export const NAMESPACE_ENTIDADE_SINTETICA = "6f1b3c54-0154-4a8e-9d2b-c0a5e7f48e10";

export interface TabelaAuditada {
  tabela: string;
  /** Colunas que NÃO entram em `changes` (nunca o valor). */
  omite: readonly string[];
  /** Tabela sem `id uuid`: colunas da chave que formam o `entity_id` sintético (UUID v5). */
  chave?: readonly string[];
  /** Alto volume: UPDATE grava só as colunas que mudaram. */
  slim?: boolean;
}

/**
 * LISTA ÚNICA das 55 tabelas e das colunas sensíveis de cada uma. Critério: segredo/hash/nonce/MAC/
 * sal/vetor, conteúdo de mensagem e documento, texto livre que pode ter dado de pessoa, nome e
 * contato de pessoa, referência interna de armazenamento (`*_storage_key`) e chave de idempotência.
 */
export const TABELAS_AUDITADAS: readonly TabelaAuditada[] = [
  // Negócio
  { tabela: "account_visits", omite: [] },
  { tabela: "opportunity_message_threads", omite: ["last_message_preview"] },
  { tabela: "opportunity_enrichment_suggestions", omite: ["value", "previous_value"] },
  {
    tabela: "custom_field_values",
    omite: ["value_text", "value_number", "value_date", "value_boolean", "value_option_id"],
  },
  {
    tabela: "presales_demands",
    omite: [
      "idempotency_key",
      "envelope",
      "sheet",
      "objective",
      "delivery_error",
      "remote_assigned_to",
      "remote_returned_reason",
    ],
  },
  {
    tabela: "presales_demand_cancellations",
    omite: ["justification", "decision_note", "send_error"],
  },
  { tabela: "presales_demand_documents", omite: ["document_ref", "filename", "upload_error"] },
  {
    tabela: "presales_demand_project_state",
    omite: ["owner_name", "scope_summary", "technical_risks", "poc", "working_value", "link"],
  },
  {
    tabela: "presales_proposal_document_history",
    omite: ["document_filename", "document_storage_key"],
  },
  {
    tabela: "presales_proposal_provenance",
    omite: [
      "payment_terms",
      "delivery_terms",
      "link",
      "approved_by_name",
      "document_filename",
      "document_storage_key",
      "commercial_assumptions",
      "exclusions",
    ],
  },
  // Configuração / preferência
  { tabela: "ai_analysis_schedules", omite: ["prompt"] },
  { tabela: "user_ui_preferences", omite: ["value"] },
  // Conversa e documento
  { tabela: "opportunity_messages", omite: ["body", "sender_display_name"] },
  {
    tabela: "opportunity_message_attachments",
    omite: ["file_name", "storage_key", "error_message"],
  },
  {
    tabela: "communication_messages",
    omite: [
      "body",
      "body_html",
      "subject",
      "from_address",
      "from_name",
      "to_addresses",
      "cc_addresses",
      "bcc_addresses",
      "wa_message_id",
      "external_message_id",
    ],
  },
  {
    tabela: "communication_message_attachments",
    omite: ["file_name", "storage_key", "scan_error", "content_id"],
  },
  { tabela: "ai_analysis_threads", omite: ["title"] },
  { tabela: "ai_analysis_turns", omite: ["content", "output"] },
  { tabela: "document_chunks", omite: ["text", "embedding"], slim: true },
  // Ledger próprio
  { tabela: "opportunity_stage_history", omite: ["reopened_from_outcome_reason"] },
  { tabela: "opportunity_value_trail", omite: ["note", "changed_by_name"] },
  {
    tabela: "presales_demand_events",
    omite: ["note", "reason", "actor_name", "details", "idempotency_key"],
  },
  { tabela: "iam_refusal_ledger", omite: [] },
  {
    tabela: "iam_contingency_event",
    omite: [],
    chave: ["organization_id", "contingency_event_id"],
  },
  // Técnica
  {
    tabela: "ai_runs",
    omite: ["input_snapshot", "output", "evidence", "error_message"],
    slim: true,
  },
  { tabela: "automation_runs", omite: ["result", "error", "idempotency_key"] },
  { tabela: "enrichment_runs", omite: ["error_message"] },
  { tabela: "sla_events", omite: ["detail"] },
  { tabela: "notifications", omite: ["title", "body", "route"], slim: true },
  { tabela: "daily_briefings", omite: ["lines"] },
  { tabela: "account_health_snapshots", omite: [] },
  { tabela: "account_intelligence_snapshots", omite: ["sections", "evidence"] },
  { tabela: "pipeline_health_snapshots", omite: [] },
  {
    tabela: "calendar_events",
    omite: ["title", "description", "location", "external_id"],
    slim: true,
  },
  {
    tabela: "presales_inbound_idempotency",
    omite: ["idempotency_key", "request_hash", "response"],
  },
  { tabela: "erasure_value_trail_scrub", omite: ["new_note"] },
  { tabela: "owner_backfill_log", omite: [] },
  { tabela: "iam_event_outbox", omite: ["payload", "last_error"] },
  { tabela: "iam_logout_outbox", omite: ["cmiam_sid", "last_error"] },
  { tabela: "iam_ended_sid", omite: ["sid"], chave: ["organization_id", "sid"] },
  { tabela: "iam_machine_jti", omite: ["jti"], chave: ["organization_id", "jti"] },
  {
    tabela: "iam_login_tx",
    omite: ["state_sha256", "nonce", "code_verifier", "browser_binding_sha256", "return_to"],
    chave: ["organization_id", "state_sha256"],
  },
  { tabela: "iam_jwks_cache", omite: ["jwks"], chave: ["organization_id"] },
  {
    tabela: "iam_availability_evidence",
    omite: ["nonce_hash"],
    chave: ["evidence_id"],
  },
  // Segredo ou credencial
  {
    tabela: "user_sessions",
    omite: ["refresh_token_hash", "user_agent", "ip", "cmiam_sid"],
    slim: true,
  },
  { tabela: "password_history", omite: ["password_hash"] },
  {
    tabela: "iam_contingency_code",
    omite: ["code_mac"],
    chave: ["organization_id", "code_id"],
  },
  {
    tabela: "iam_contingency_credential",
    omite: ["salt", "verifier_mac"],
    chave: ["organization_id", "local_user_id"],
  },
  { tabela: "iam_temporary_access", omite: ["code_mac", "reason"] },
  {
    tabela: "iam_machine_key",
    omite: ["public_key"],
    chave: ["organization_id", "kid"],
  },
  {
    tabela: "iam_applied_operation",
    omite: ["idempotency_key", "request_sha256", "item_result", "fencing_token"],
    chave: ["organization_id", "idempotency_key"],
  },
  // Estado de integração CMIaM
  { tabela: "iam_integration", omite: [], chave: ["organization_id"] },
  { tabela: "iam_link_state", omite: ["security_cursor"], chave: ["organization_id"] },
  { tabela: "iam_account_link", omite: [], chave: ["organization_id", "account_link_id"] },
  {
    tabela: "iam_handover_parked",
    omite: [],
    chave: ["organization_id", "local_user_id", "item_type"],
  },
];

const FUNCAO = "audit_log_capture_ext";
const AJUDANTE = "audit_synthetic_entity_id";
const POLICY = "audit_log_owner_definer_insert";
const MARCA_PGCRYPTO_CRIADA = "CRM-AUDIT48b: pgcrypto criada pela 0154";

function lit(texto: string): string {
  return `'${texto.replace(/'/g, "''")}'`;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  const previa = await sql<{ existe: boolean }>`
    select exists(select 1 from pg_extension where extname = 'pgcrypto') as existe
  `.execute(db);
  const jaExistia = previa.rows[0]?.existe === true;
  await sql`create extension if not exists pgcrypto`.execute(db);
  const esquema = await sql<{ nome: string }>`
    select extnamespace::regnamespace::text as nome from pg_extension where extname = 'pgcrypto'
  `.execute(db);
  const digest = `${esquema.rows[0]?.nome ?? "public"}.digest`;

  const hexNamespace = NAMESPACE_ENTIDADE_SINTETICA.replace(/-/g, "");
  await sql
    .raw(
      `create or replace function ${AJUDANTE}(p_tabela text, p_chave text[]) returns uuid
       language sql immutable strict
       set search_path = pg_catalog, public
       as $$
         select encode(
                  set_byte(set_byte(b, 6, (get_byte(b, 6) & 15) | 80), 8, (get_byte(b, 8) & 63) | 128),
                  'hex')::uuid
           from (select substring(
                          ${digest}(decode(${lit(hexNamespace)}, 'hex')
                                    || convert_to(p_tabela || chr(31) || array_to_string(p_chave, chr(31)), 'UTF8'),
                                    'sha1')
                          from 1 for 16) as b) s
       $$`,
    )
    .execute(db);
  await sql
    .raw(
      `comment on function ${AJUDANTE}(text, text[]) is ${lit(
        jaExistia ? "CRM-AUDIT48b: pgcrypto ja existia" : MARCA_PGCRYPTO_CRIADA,
      )}`,
    )
    .execute(db);

  await sql
    .raw(
      `create or replace function ${FUNCAO}() returns trigger
       language plpgsql
       security definer
       set search_path = pg_catalog, public
       as $$
       declare
         v_omit text[] := case when coalesce(tg_argv[0], '') = '' then '{}'::text[]
                               else string_to_array(tg_argv[0], ',') end;
         v_keys text[] := case when coalesce(tg_argv[1], '') = '' then '{}'::text[]
                               else string_to_array(tg_argv[1], ',') end;
         v_slim boolean := coalesce(tg_argv[2], 'full') = 'slim';
         v_o jsonb;
         v_n jsonb;
         v_row jsonb;
         v_org uuid;
         v_id uuid;
         v_old jsonb;
         v_new jsonb;
         v_dif_old jsonb;
         v_dif_new jsonb;
         v_omitidas text[];
         v_changes jsonb;
         v_actor uuid;
       begin
         v_o := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
         v_n := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
         v_row := coalesce(v_n, v_o);
         -- tenant da PROPRIA linha (nunca do contexto): escrita fora de tenant nao falha por RLS;
         -- linha sem organizacao nao e auditada e a transacao segue.
         v_org := nullif(v_row->>'organization_id', '')::uuid;
         if v_org is null then
           return coalesce(new, old);
         end if;
         if cardinality(v_keys) = 0 then
           v_id := (v_row->>'id')::uuid;
         else
           v_id := ${AJUDANTE}(tg_table_name,
                   array(select v_row->>k from unnest(v_keys) with ordinality as t(k, i) order by i));
         end if;
         if v_id is null then
           return coalesce(new, old);
         end if;
         v_old := v_o - v_omit;
         v_new := v_n - v_omit;
         if tg_op = 'UPDATE' then
           if v_o = v_n and v_slim then
             return new;
           end if;
           v_omitidas := array(select c from unnest(v_omit) as c where v_o->c is distinct from v_n->c);
           if v_slim then
             select coalesce(jsonb_object_agg(k, v_old->k), '{}'::jsonb),
                    coalesce(jsonb_object_agg(k, v_new->k), '{}'::jsonb)
               into v_dif_old, v_dif_new
               from jsonb_object_keys(v_new) as k
              where v_old->k is distinct from v_new->k;
             if v_dif_new = '{}'::jsonb and coalesce(cardinality(v_omitidas), 0) = 0 then
               return new;
             end if;
             v_old := v_dif_old;
             v_new := v_dif_new;
           end if;
         end if;
         begin
           v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
         exception when others then
           v_actor := null;
         end;
         v_changes := jsonb_build_object('old', v_old, 'new', v_new) || audit_actor_context();
         if coalesce(cardinality(v_omitidas), 0) > 0 then
           v_changes := v_changes || jsonb_build_object('omitted_columns', to_jsonb(v_omitidas));
         end if;
         insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id,
                                changes, request_id, trace_id, actor_service)
         values (
           v_org, v_actor, lower(tg_op), tg_table_name, v_id, v_changes,
           nullif(current_setting('app.current_request_id', true), ''),
           nullif(current_setting('app.current_trace_id', true), ''),
           nullif(current_setting('app.current_actor_service', true), '')
         );
         return coalesce(new, old);
       end;
       $$`,
    )
    .execute(db);
  await sql.raw(`revoke all on function ${FUNCAO}() from public`).execute(db);

  // O dono do audit_log esta sob FORCE RLS: a funcao (que roda com o privilegio dele) precisa de
  // uma policy de INSERT propria. Presa ao tenant da linha, nunca nulo.
  await sql
    .raw(
      `do $$ begin
         execute format('create policy ${POLICY} on audit_log for insert to %I with check (organization_id is not null)', current_user);
       end $$`,
    )
    .execute(db);

  for (const { tabela, omite, chave, slim } of TABELAS_AUDITADAS) {
    const args = [omite.join(","), (chave ?? []).join(","), slim ? "slim" : "full"]
      .map(lit)
      .join(", ");
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela}
         for each row execute function ${FUNCAO}(${args})`,
      )
      .execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const { tabela } of TABELAS_AUDITADAS) {
    await sql.raw(`drop trigger if exists audit_${tabela} on ${tabela}`).execute(db);
  }
  await sql.raw(`drop policy if exists ${POLICY} on audit_log`).execute(db);
  await sql.raw(`drop function if exists ${FUNCAO}()`).execute(db);
  const marca = await sql<{ criada: boolean }>`
    select coalesce(obj_description(to_regprocedure(${AJUDANTE + "(text, text[])"}), 'pg_proc') = ${MARCA_PGCRYPTO_CRIADA}, false) as criada
  `.execute(db);
  await sql.raw(`drop function if exists ${AJUDANTE}(text, text[])`).execute(db);
  if (marca.rows[0]?.criada === true) {
    await sql`drop extension if exists pgcrypto`.execute(db);
  }
}
