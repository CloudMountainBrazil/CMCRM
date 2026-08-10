import "dotenv/config";
import { ImapFlow } from "imapflow";
import { createDb, createPool, withTenant } from "db";
import { decryptSecret } from "../src/integrations/token-crypto.js";

/**
 * doc 12 §3 Fase 13 — injeta uma mensagem REAL na caixa IMAP real de uma conexão já
 * configurada (`integration_custom_email_connections`), via `APPEND` real do protocolo IMAP
 * (comando padrão, usado por qualquer cliente de e-mail para gravar Rascunhos/Enviados) —
 * conexão real, servidor real (Gmail), nunca um mock em processo. Único jeito prático de
 * provar o pipeline de ponta a ponta (`syncCustomEmailConnection` → resolução de domínio →
 * agente de IA → Aprovação real) sem depender de um segundo domínio de e-mail real controlado
 * pelo proprietário do produto especificamente para este teste — o `From:` da mensagem
 * apendada é tão "real" quanto o que o próprio código trata como confiável hoje (o servidor
 * IMAP nunca valida SPF/DKIM do que já está na caixa; mesma superfície de confiança já
 * existente, achado registrado na revisão de segurança desta fase).
 *
 * Uso: pnpm append-test-email <organizationId> <fromAddress> <fromName> <subject> <bodyText> [authResults]
 *
 * `authResults` (opcional, "-" ou omitido = nenhum) — cabeçalho `Authentication-Results`
 * sintético (ex. "mx.google.com; dkim=pass header.i=@dominio.com; spf=pass") usado só para
 * testar o GATE de autenticação do próprio código (`isSenderAuthenticated`, `imap-sync.ts`,
 * achado ALTO da revisão de segurança desta fase) — `APPEND` nunca passa pelo pipeline real de
 * recepção do Gmail (que é quem normalmente grava esse cabeçalho de verdade), então não há
 * outra forma de exercitar o caminho "remetente autenticado" via este script; não é uma prova
 * de SPF/DKIM real, só da lógica de parsing/decisão do código.
 */
async function main() {
  const [organizationId, fromAddress, fromName, subject, bodyText, authResults] = process.argv.slice(2);
  if (!organizationId || !fromAddress || !subject || !bodyText) {
    console.error("uso: tsx scripts/append-test-email.ts <organizationId> <fromAddress> <fromName|-> <subject> <bodyText> [authResults]");
    process.exit(1);
  }

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) throw new Error("APP_DATABASE_URL ausente.");
  const db = createDb(createPool(connectionString, 2));

  const connection = await withTenant(db, { organizationId }, (trx) =>
    trx.selectFrom("integration_custom_email_connections").selectAll().where("user_id", "is", null).executeTakeFirstOrThrow(),
  );

  const password = decryptSecret(connection.password_encrypted);
  const client = new ImapFlow({
    host: connection.imap_host,
    port: connection.imap_port,
    secure: connection.imap_use_tls,
    tls: connection.imap_use_tls ? { servername: connection.imap_host } : undefined,
    auth: { user: connection.username, pass: password },
    logger: false,
  });

  await client.connect();
  const messageId = `<e2e-fase13-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.cmcrm.local>`;
  const displayFrom = fromName && fromName !== "-" ? `"${fromName}" <${fromAddress}>` : fromAddress;
  const raw = [
    ...(authResults && authResults !== "-" ? [`Authentication-Results: ${authResults}`] : []),
    `From: ${displayFrom}`,
    `To: ${connection.username}`,
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    bodyText,
    ``,
  ].join("\r\n");

  await client.append("INBOX", raw, [], new Date());
  await client.logout();
  console.log(`[append-test-email] mensagem real anexada ao INBOX real (messageId=${messageId})`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
