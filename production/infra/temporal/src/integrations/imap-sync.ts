import { randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { decryptSecret } from "./token-crypto.js";
import { resolvePublicHost } from "./host-guard.js";

export interface CustomEmailConnectionRow {
  id: string;
  organization_id: string;
  imap_host: string;
  imap_port: number;
  imap_use_tls: boolean;
  username: string;
  password_encrypted: string;
  last_synced_at: Date | null;
}

export interface SyncCustomEmailConnectionResult {
  connectionId: string;
  messagesIngested: number;
  status: "conectado" | "erro";
  errorMessage: string | null;
}

/**
 * Fase 12 (doc 12): primeira implementação REAL de ingestão de e-mail inbound do sistema —
 * `ingestGoogleNotificationActivity`/`ingestMicrosoftNotificationActivity` nunca escreveram em
 * `communications` de verdade (achado da investigação de arquitetura desta fase). Modelo de
 * dedupe idêntico ao de `ingestWhatsappMessage` (`activities.ts`): checagem explícita de
 * `external_message_id` antes de inserir (não `onConflict`, mesmo motivo — índice único
 * parcial). Agrupamento de thread por `contact_email` (mesmo padrão de `contact_phone` do
 * WhatsApp) — não pelo header `References`/`In-Reply-To`, simplificação real registrada aqui
 * (linkar pelo header exigiria parsear/persistir a árvore de referências, fora do escopo desta
 * primeira versão).
 *
 * IMAP SEARCH SINCE tem granularidade de DIA, não de timestamp — pode reexaminar mensagens do
 * mesmo dia em polls seguidos; inofensivo aqui porque a dedupe por `external_message_id` é a
 * garantia real de idempotência, não a busca em si.
 */
export async function syncCustomEmailConnection(db: Kysely<Database>, connection: CustomEmailConnectionRow): Promise<SyncCustomEmailConnectionResult> {
  let messagesIngested = 0;
  let resolvedIp: string;
  try {
    // Achado HIGH da revisão de segurança desta fase: revalida o host a CADA poll (não confia
    // só na validação feita quando a conexão foi salva) — sem isso, um registro DNS que
    // apontava para um host público na hora de salvar poderia ser repontado para rede interna
    // depois (DNS rebinding), e o worker de polling passaria a bater em endereço privado
    // silenciosamente a cada ciclo.
    resolvedIp = await resolvePublicHost(connection.imap_host);
  } catch (err) {
    return { connectionId: connection.id, messagesIngested: 0, status: "erro", errorMessage: err instanceof Error ? err.message : "host não permitido." };
  }

  const client = new ImapFlow({
    host: resolvedIp,
    port: connection.imap_port,
    secure: connection.imap_use_tls,
    tls: connection.imap_use_tls ? { servername: connection.imap_host } : undefined,
    auth: { user: connection.username, pass: decryptSecret(connection.password_encrypted) },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const since = connection.last_synced_at ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
      // `search()` devolve `false` (não array vazio) quando nenhuma mensagem casa o filtro.
      const uids = (await client.search({ since }, { uid: true })) || [];
      for (const uid of uids) {
        const message = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
        if (!message || !message.source) continue;
        const parsed = await simpleParser(message.source);
        const messageId = parsed.messageId ?? message.envelope?.messageId ?? `imap-${connection.id}-${uid}`;
        const fromAddress = parsed.from?.value[0]?.address ?? message.envelope?.from?.[0]?.address;
        if (!fromAddress) continue;
        const fromName = parsed.from?.value[0]?.name ?? message.envelope?.from?.[0]?.name ?? null;
        const bodyText = parsed.text ?? parsed.subject ?? "(sem conteúdo)";
        const occurredAt = (parsed.date ?? message.envelope?.date ?? new Date()).toISOString();

        const ingested = await withTenant(db, { organizationId: connection.organization_id }, async (trx) => {
          const existingMessage = await trx.selectFrom("communication_messages").select("id").where("external_message_id", "=", messageId).executeTakeFirst();
          if (existingMessage) return false;

          const preview = bodyText.length > 140 ? `${bodyText.slice(0, 140)}…` : bodyText;
          const existingThread = await trx
            .selectFrom("communications")
            .select(["id", "status"])
            .where("channel", "=", "email")
            .where("contact_email", "=", fromAddress)
            .orderBy("created_at", "desc")
            .limit(1)
            .executeTakeFirst();

          let communicationId: string;
          if (existingThread) {
            communicationId = existingThread.id;
            await trx
              .updateTable("communications")
              .set({
                status: existingThread.status === "resolvida" ? "aguardando_humano" : existingThread.status,
                last_message_at: occurredAt,
                last_message_preview: preview,
                contact_name: fromName ?? undefined,
              })
              .where("id", "=", communicationId)
              .execute();
          } else {
            communicationId = randomUUID();
            await trx
              .insertInto("communications")
              .values({
                id: communicationId,
                organization_id: connection.organization_id,
                channel: "email",
                contact_email: fromAddress,
                contact_name: fromName,
                status: "aguardando_humano",
                last_message_at: occurredAt,
                last_message_preview: preview,
              })
              .execute();
          }

          await trx
            .insertInto("communication_messages")
            .values({
              organization_id: connection.organization_id,
              communication_id: communicationId,
              direction: "inbound",
              kind: "text",
              body: bodyText,
              external_message_id: messageId,
              delivery_status: null,
              sent_at: occurredAt,
            })
            .execute();
          return true;
        });
        if (ingested) messagesIngested += 1;
      }
    } finally {
      lock.release();
    }
    await client.logout();
    return { connectionId: connection.id, messagesIngested, status: "conectado", errorMessage: null };
  } catch (err) {
    try {
      await client.logout();
    } catch {
      // melhor-esforço — se o connect já falhou não há sessão para encerrar.
    }
    return { connectionId: connection.id, messagesIngested, status: "erro", errorMessage: err instanceof Error ? err.message : "falha desconhecida ao sincronizar." };
  }
}
