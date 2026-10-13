import { Kysely, sql } from "kysely";

const REDACTED_MARKER = "[redigido pela migration 0090]";

/**
 * Autorizado pelo dono, 12/10/2026 ("Autorizado"), em resposta ao achado abaixo — e só para
 * ele. A migration 0088 (10/10/2026) fechou o vazamento NOVO: a partir dela, o trigger não
 * copia mais `password_hash`/`access_token_encrypted`/`refresh_token_encrypted`/
 * `client_state_encrypted` para `audit_log`. O que a 0088 documentou mas não tratou foi o
 * HISTÓRICO: linhas gravadas ANTES dela ainda têm o valor sensível dentro de `changes`.
 *
 * Medido hoje (12/10/2026) no dev, por contagem/padrão — nunca lendo o valor:
 *   - `entity_table = 'users'`, 81 linhas com `password_hash` real em `changes->'old'` e/ou
 *     `changes->'new'`, `created_at` entre 17/09 e 29/09/2026 (todas anteriores à 0088);
 *   - `integration_connections`/`integration_watches` (tokens/segredo cifrado, mesmo risco
 *     descrito na 0088): **zero** linhas no histórico. O tratamento abaixo cobre as duas
 *     tabelas mesmo assim — mesma lista de colunas da 0088, por precaução, não por achado novo.
 *
 * NÃO SE APAGA LINHA — `audit_log` é ledger de auditoria, trilha forense: quem mudou o quê e
 * quando continua lá, com todos os demais campos de `changes` intactos. Só o VALOR do segredo
 * é trocado por um marcador explícito, via `jsonb_set(..., create_missing = false)`: se o
 * caminho não existir (ex.: `changes->'new'` é `null` numa linha de `delete`, ou o objeto
 * existe mas não tem aquela chave), a chamada não cria nada e devolve o jsonb inalterado —
 * comportamento confirmado manualmente em dado sintético antes de tocar em linha real.
 *
 * --- privilégio: `audit_log` não tem policy de UPDATE para ninguém (migration 0013) --------
 * `cmcrm_app` só tem select/insert; `cmcrm_retention` (0051) só tem select/delete — nenhuma das
 * duas alcança UPDATE, e RLS está FORCED, então GRANT sem policy não adiantaria. No dev, esta
 * migration roda como `cmcrm_admin` (superusuário, bypassrls), que já ignora RLS e GRANT; o
 * UPDATE funcionaria sem mais nada. Mas para não depender de a migration SEMPRE rodar como
 * superusuário — outro ambiente pode usar um role dedicado, sem esse privilégio —, este `up()`
 * concede UPDATE e abre uma policy permissiva **só para quem estiver executando a migration,
 * só dentro desta mesma transação**, e desfaz as duas coisas ao final: mesmo padrão de
 * "privilégio mínimo, assumido e devolvido" já usado para a role `cmcrm_retention` (0051).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // concede, a quem estiver executando esta migration, só o que falta para redigir
  await sql`grant update on audit_log to current_user`.execute(db);
  await sql`
    create policy audit_log_migration_0090_redact on audit_log
    for update to current_user using (true) with check (true)
  `.execute(db);

  // --- users.password_hash -----------------------------------------------------------------
  await sql`
    update audit_log
    set changes = jsonb_set(
      jsonb_set(changes, '{old,password_hash}', to_jsonb(${REDACTED_MARKER}::text), false),
      '{new,password_hash}', to_jsonb(${REDACTED_MARKER}::text), false
    )
    where changes->'old'->'password_hash' is not null
       or changes->'new'->'password_hash' is not null
  `.execute(db);

  // --- integration_connections.{access_token_encrypted,refresh_token_encrypted} -----------
  await sql`
    update audit_log
    set changes = jsonb_set(
      jsonb_set(
        jsonb_set(
          jsonb_set(changes, '{old,access_token_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false),
          '{new,access_token_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false
        ),
        '{old,refresh_token_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false
      ),
      '{new,refresh_token_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false
    )
    where changes->'old'->'access_token_encrypted' is not null
       or changes->'new'->'access_token_encrypted' is not null
       or changes->'old'->'refresh_token_encrypted' is not null
       or changes->'new'->'refresh_token_encrypted' is not null
  `.execute(db);

  // --- integration_watches.client_state_encrypted ------------------------------------------
  await sql`
    update audit_log
    set changes = jsonb_set(
      jsonb_set(changes, '{old,client_state_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false),
      '{new,client_state_encrypted}', to_jsonb(${REDACTED_MARKER}::text), false
    )
    where changes->'old'->'client_state_encrypted' is not null
       or changes->'new'->'client_state_encrypted' is not null
  `.execute(db);

  // devolve o privilégio exatamente como estava antes desta migration
  await sql`drop policy if exists audit_log_migration_0090_redact on audit_log`.execute(db);
  await sql`revoke update on audit_log from current_user`.execute(db);
}

export async function down(_db: Kysely<unknown>): Promise<void> {
  // Irreversível por desenho: o valor original do segredo não é guardado em lugar nenhum —
  // não existe para onde "voltar" (mesma ressalva da 0051/0088 sobre histórico de audit_log:
  // decisão sobre o dado já gravado é do dono, não desta migration). `down()` existe só para
  // satisfazer a interface do migrator; nada a desfazer.
}
