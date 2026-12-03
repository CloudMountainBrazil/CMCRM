import { Kysely, sql } from "kysely";

/**
 * AUD5 (03/12/2026, decisão do dono "(b) Auditoria CMCRM") — fecha a seção 5 do AUD1: tabelas que
 * uma rota de ESCRITA altera e que não deixavam linha em `audit_log`. Mapa completo (quem lê o
 * ledger, volume, desempenho, tabela a tabela coberta/excluída) em `docs/tecnico/auditoria.md`.
 *
 * ## O que entra por trigger
 * - Genérico `audit_log_capture()` (0013/0123), tabelas sem segredo: `password_policies`,
 *   `pipelines`, `stages`, `custom_field_definitions`, `custom_field_options`,
 *   `company_products`, `opportunity_products`, `opportunity_stakeholders`.
 * - Função dedicada que TIRA o segredo da fotografia (mesmo padrão da 0088/0090):
 *   `integration_custom_email_connections` (`password_encrypted`), `integration_calendar_connections`
 *   (`access_token_encrypted`, `refresh_token_encrypted`, `oauth_state`), `automation_rules`
 *   (`action_payload.secretEncrypted`, o segredo HMAC do webhook).
 * - `organizations` (função dedicada: a organização é a própria linha, `id` é o tenant). Só INSERT
 *   e UPDATE — DELETE fica de fora porque a limpeza de tenants de teste apaga a organização fora de
 *   um tenant e o INSERT em `audit_log` (RLS) falharia. Os contadores de consumo de IA/enriquecimento
 *   mudam a cada chamada: saem da fotografia e uma mudança SÓ de contador não grava linha.
 *
 * ## O que NÃO entra por trigger (e por quê) — ver docs/tecnico/auditoria.md
 * `user_sessions` e `password_history` (rotação a cada refresh; guardam hash — a trilha é por evento
 * explícito, `auth.local.*`), tabelas `platform_*` (sem `organization_id`, o RLS do `audit_log` não
 * aceitaria — a trilha é por evento explícito do serviço) e as de volume técnico.
 *
 * Reversível: `down()` remove os triggers e as funções novas. Nada do que já está em `audit_log`
 * é tocado.
 */
const GENERICAS = [
  "password_policies",
  "pipelines",
  "stages",
  "custom_field_definitions",
  "custom_field_options",
  "company_products",
  "opportunity_products",
  "opportunity_stakeholders",
] as const;

/**
 * `retira`: coluna inteira (`password_encrypted`) ou caminho dentro de um jsonb (`coluna.chave`,
 * vira o operador `#-`). `automation_rules.action_payload.secretEncrypted` é o segredo HMAC cifrado
 * do webhook (mesma classe do achado do export, 10/11/2026): não pode ser copiado para o ledger.
 */
const COM_SEGREDO: ReadonlyArray<{ tabela: string; colunas: readonly string[] }> = [
  { tabela: "automation_rules", colunas: ["action_payload.secretEncrypted"] },
  { tabela: "integration_custom_email_connections", colunas: ["password_encrypted"] },
  {
    tabela: "integration_calendar_connections",
    colunas: ["access_token_encrypted", "refresh_token_encrypted", "oauth_state"],
  },
];

/** Contadores que a plataforma move a cada chamada de IA/enriquecimento: ruído, não configuração. */
const CONTADORES_DE_ORGANIZACAO = [
  "ai_current_month_usage_usd",
  "ai_current_month_key",
  "enrichment_current_month_tokens",
  "enrichment_usage_month",
] as const;

function corpoDaFuncao(nome: string, retira: readonly string[], idDaOrg: boolean): string {
  const subtrai = retira
    .map((c) => (c.includes(".") ? ` #- '{${c.split(".").join(",")}}'` : ` - '${c}'`))
    .join("");
  const org = idDaOrg
    ? "coalesce(new.id, old.id)"
    : "coalesce(new.organization_id, old.organization_id)";
  const semMudanca = idDaOrg
    ? `if tg_op = 'UPDATE' and v_old = v_new then
        return new;
      end if;`
    : "";
  return `
    create or replace function ${nome}() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
      v_actor_service text;
      v_old jsonb;
      v_new jsonb;
    begin
      v_org_id := ${org};
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      v_actor_service := nullif(current_setting('app.current_actor_service', true), '');
      v_old := case when tg_op = 'INSERT' then null else (to_jsonb(old)${subtrai}) end;
      v_new := case when tg_op = 'DELETE' then null else (to_jsonb(new)${subtrai}) end;
      ${semMudanca}
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id, actor_service)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object('old', v_old, 'new', v_new) || audit_actor_context(),
        v_request_id,
        v_trace_id,
        v_actor_service
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const tabela of GENERICAS) {
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela}
         for each row execute function audit_log_capture()`,
      )
      .execute(db);
  }

  for (const { tabela, colunas } of COM_SEGREDO) {
    const funcao = `audit_log_capture_${tabela}`;
    await sql.raw(corpoDaFuncao(funcao, colunas, false)).execute(db);
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela}
         for each row execute function ${funcao}()`,
      )
      .execute(db);
  }

  await sql
    .raw(corpoDaFuncao("audit_log_capture_organizations", CONTADORES_DE_ORGANIZACAO, true))
    .execute(db);
  await sql`
    create trigger audit_organizations after insert or update on organizations
    for each row execute function audit_log_capture_organizations()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_organizations on organizations`.execute(db);
  await sql`drop function if exists audit_log_capture_organizations()`.execute(db);
  for (const { tabela } of COM_SEGREDO) {
    await sql.raw(`drop trigger if exists audit_${tabela} on ${tabela}`).execute(db);
    await sql.raw(`drop function if exists audit_log_capture_${tabela}()`).execute(db);
  }
  for (const tabela of GENERICAS) {
    await sql.raw(`drop trigger if exists audit_${tabela} on ${tabela}`).execute(db);
  }
}
