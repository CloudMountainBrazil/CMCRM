import { Kysely } from "kysely";

/**
 * Wireframe de e-mail (11/08/2026, artifact `c413b355-...`) — assinatura de e-mail padrão da
 * organização, aplicada automaticamente no compose (novo/resposta/encaminhamento). O modelo
 * referencia dados do próprio usuário (`{{nome}}`/`{{cargo}}`/`{{telefone}}`), que hoje
 * `users` não tem (só `name`/`email`) — `phone`/`job_title` são campos novos, preenchidos
 * pelo próprio usuário em "Minha conta" (`PATCH /users/me`).
 *
 * `email_signature_template` fica em `organizations`, não em `users`: é um modelo ÚNICO por
 * organização, configurado só por `org_admin` (`PATCH /organizations/me/
 * email-signature-template`, mesmo guard de `updateWhatsappConfig`/`updateApprovalSettings`)
 * — decisão do proprietário do produto: a assinatura de cada usuário é sempre GERADA
 * automaticamente a partir deste modelo + os próprios dados, sem versão salva por pessoa
 * (nenhum "override" persistido).
 *
 * HTML sanitizado no servidor antes de persistir (`sanitizeOutboundEmailHtml`, mesma
 * função/allowlist já usada no envio de e-mail) — defesa em profundidade, mesmo padrão já
 * estabelecido no módulo de comunicações.
 *
 * Sem backfill sintético em nenhuma das três colunas — ficam `null` até o usuário/admin
 * preencher.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("users")
    .addColumn("phone", "text")
    .addColumn("job_title", "text")
    .execute();
  await db.schema
    .alterTable("organizations")
    .addColumn("email_signature_template", "text")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("organizations").dropColumn("email_signature_template").execute();
  await db.schema.alterTable("users").dropColumn("job_title").dropColumn("phone").execute();
}
