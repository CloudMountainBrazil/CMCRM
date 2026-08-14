import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 — achado real ao rodar a suíte completa: `ReadAiWebhookController` resolve
 * a organização por `config->>'webhookToken'` em `integration_settings` ANTES de existir
 * contexto de tenant (mesmo motivo real de `organizations_select_scheduler`/
 * `integration_connections_select_scheduler`/`integration_watches` no webhook do Google/
 * Microsoft — o teste de regressão `with-scheduler-allowlist.spec.ts`, CMCRM-P3-005, pegou o
 * uso novo de `withScheduler()` sem a policy correspondente).
 *
 * `integration_settings` (migration 0044) nunca tinha ganho uma policy `_select_scheduler`
 * porque, até esta fase, NENHUMA integração `storage: "generic"` precisava resolver tenant a
 * partir do próprio webhook (Econodata/Pre-Sales não recebem webhook nenhum). Read.ai é a
 * primeira.
 *
 * ⚠ Revisão consciente do risco (mesmo critério do CMCRM-P3-005, que este teste de regressão
 * aplica a toda policy nova): esta policy libera SELECT cross-tenant em `integration_settings`
 * para a conexão marcada `app.is_scheduler`, o que inclui `secret_ciphertext`. Precedente já
 * aceito no código-base para exatamente este risco: `integrations-webhook.controller.ts`
 * (Microsoft) já lê `integration_watches.client_state_encrypted` cross-tenant pela MESMA razão
 * (resolver `subscriptionId` → organização antes de tenant existir) — em ambos os casos o valor
 * exposto é SEMPRE ciphertext AES-256-GCM (nunca o segredo em claro), inútil sem
 * `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` (que não está no banco). O controller do Read.ai só usa
 * essa leitura para decifrar o `webhookSecret` daquela ÚNICA organização já identificada pelo
 * token da própria URL — nunca itera outras linhas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create policy integration_settings_select_scheduler on integration_settings for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists integration_settings_select_scheduler on integration_settings`.execute(
    db,
  );
}
