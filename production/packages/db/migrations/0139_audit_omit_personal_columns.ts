import { Kysely, sql } from "kysely";

const OMITIDO = "[omitido]";

/**
 * AUD9 (03/12/2026, decisão do dono "Sim, corrigir"). A auditoria nova da 0138 deixava dado pessoal
 * no ledger depois da eliminação LGPD do titular (provado no AUD8, `AUD5-CMCRM.md`): texto livre
 * `notes` de `company_products`/`opportunity_products`, `account_email` das conexões de calendário
 * e `username` (normalmente um e-mail) das conexões de e-mail personalizado.
 *
 * ## O que muda
 * 1. Os triggers dessas quatro tabelas deixam de gravar o valor dessas colunas em `old`/`new`:
 *    gravam `"[omitido]"` no lugar (a chave fica, o valor não). Quem, quando, qual id, qual
 *    operação e as demais colunas continuam na linha. Dedicadas para as duas tabelas de produto
 *    (saem do `audit_log_capture()` genérico) e reescritas para as duas de integração (mantêm a
 *    retirada de segredos da 0138).
 * 2. O histórico já gravado é tratado aqui mesmo: o valor dessas colunas em linhas antigas de
 *    `audit_log` é trocado pelo marcador (não se apaga a linha — é a trilha). Assim, mesmo um
 *    titular eliminado ANTES desta migration deixa de ter o e-mail no ledger.
 *    `purgeSubjectAuditTrail` ganha, em paralelo, a busca por `user_id`/`person_id` no JSON.
 *
 * ## Privilégio do UPDATE histórico
 * Mesmo padrão da 0090: `audit_log` não tem policy de UPDATE; concede-se UPDATE e abre-se uma
 * policy só para `current_user`, nesta transação, e devolve-se ao final.
 *
 * ## Reversão
 * `down()` devolve os triggers/funções ao estado da 0138 e remove a função auxiliar. O valor
 * omitido no histórico NÃO volta (era o objetivo: o dado pessoal saiu do ledger).
 */

/** Colunas pessoais por tabela (as demais colunas seguem gravadas). */
const PESSOAIS: ReadonlyArray<{ tabela: string; colunas: readonly string[] }> = [
  { tabela: "company_products", colunas: ["notes"] },
  { tabela: "opportunity_products", colunas: ["notes"] },
  { tabela: "integration_calendar_connections", colunas: ["account_email"] },
  { tabela: "integration_custom_email_connections", colunas: ["username"] },
];

/** Segredos que a 0138 já retira (continuam retirados). */
const SEGREDOS: Record<string, readonly string[]> = {
  integration_custom_email_connections: ["password_encrypted"],
  integration_calendar_connections: [
    "access_token_encrypted",
    "refresh_token_encrypted",
    "oauth_state",
  ],
};

const arrayDeTexto = (cols: readonly string[]): string =>
  "array[" + cols.map((c) => "'" + c + "'").join(",") + "]";

function corpo(nome: string, segredos: readonly string[], pessoais: readonly string[]): string {
  const subtrai = segredos.map((c) => ` - '${c}'`).join("");
  const lista = pessoais.length > 0 ? arrayDeTexto(pessoais) : null;
  const envolve = (linha: string): string => {
    const base = "to_jsonb(" + linha + ")" + subtrai;
    return lista ? "audit_omitir_pessoais(" + base + ", " + lista + ")" : "(" + base + ")";
  };
  return `
    create or replace function ${nome}() returns trigger as $$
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
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else ${envolve("old")} end,
                           'new', case when tg_op = 'DELETE' then null else ${envolve("new")} end)
          || audit_actor_context(),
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
  // troca o valor das chaves listadas por "[omitido]" (só se existirem e não forem null)
  await sql
    .raw(
      `create or replace function audit_omitir_pessoais(j jsonb, chaves text[]) returns jsonb as $$
       declare k text; r jsonb := j;
       begin
         if j is null or jsonb_typeof(j) <> 'object' then return j; end if;
         foreach k in array chaves loop
           if r ? k and jsonb_typeof(r->k) <> 'null' then
             r := jsonb_set(r, array[k], to_jsonb('${OMITIDO}'::text), false);
           end if;
         end loop;
         return r;
       end;
       $$ language plpgsql immutable`,
    )
    .execute(db);

  for (const tabela of ["company_products", "opportunity_products"]) {
    const funcao = `audit_log_capture_${tabela}`;
    await sql.raw(corpo(funcao, [], ["notes"])).execute(db);
    await sql.raw(`drop trigger if exists audit_${tabela} on ${tabela}`).execute(db);
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela}
         for each row execute function ${funcao}()`,
      )
      .execute(db);
  }
  for (const tabela of [
    "integration_calendar_connections",
    "integration_custom_email_connections",
  ]) {
    const pessoais = PESSOAIS.find((p) => p.tabela === tabela)!.colunas;
    await sql.raw(corpo(`audit_log_capture_${tabela}`, SEGREDOS[tabela]!, pessoais)).execute(db);
  }

  // histórico: troca o valor pessoal já gravado, sem apagar a linha
  await sql`grant update on audit_log to current_user`.execute(db);
  await sql`
    create policy audit_log_migration_0139_omit on audit_log
    for update to current_user using (true) with check (true)
  `.execute(db);
  for (const { tabela, colunas } of PESSOAIS) {
    const arr = arrayDeTexto(colunas);
    const diferente = (lado: string, c: string): string =>
      `coalesce(changes->'${lado}'->>'${c}', '${OMITIDO}') <> '${OMITIDO}'`;
    const temValor = colunas
      .map((c) => `(${diferente("old", c)} or ${diferente("new", c)})`)
      .join(" or ");
    await sql
      .raw(
        `update audit_log
         set changes = jsonb_set(
           jsonb_set(changes, '{old}', coalesce(audit_omitir_pessoais(changes->'old', ${arr}), 'null'::jsonb), true),
           '{new}', coalesce(audit_omitir_pessoais(changes->'new', ${arr}), 'null'::jsonb), true)
         where entity_table = '${tabela}' and (${temValor})`,
      )
      .execute(db);
  }
  await sql`drop policy if exists audit_log_migration_0139_omit on audit_log`.execute(db);
  await sql`revoke update on audit_log from current_user`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const tabela of ["company_products", "opportunity_products"]) {
    await sql.raw(`drop trigger if exists audit_${tabela} on ${tabela}`).execute(db);
    await sql
      .raw(
        `create trigger audit_${tabela} after insert or update or delete on ${tabela}
         for each row execute function audit_log_capture()`,
      )
      .execute(db);
    await sql.raw(`drop function if exists audit_log_capture_${tabela}()`).execute(db);
  }
  // integração: volta ao corpo da 0138 (só segredos retirados, sem omitir a coluna pessoal)
  for (const tabela of [
    "integration_calendar_connections",
    "integration_custom_email_connections",
  ]) {
    await sql.raw(corpo(`audit_log_capture_${tabela}`, SEGREDOS[tabela]!, [])).execute(db);
  }
  await sql`drop function if exists audit_omitir_pessoais(jsonb, text[])`.execute(db);
}
