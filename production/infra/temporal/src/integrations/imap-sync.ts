import { randomUUID, createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser, type Attachment } from "mailparser";
import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { decryptSecret } from "./token-crypto.js";
import { resolvePublicHost } from "./host-guard.js";
import { sanitizeEmailHtml } from "./email-sanitize.js";
import { putObject } from "../storage/filesystem-storage.js";
import { scanWithClamav } from "../scan/clamav-docker-scan.js";

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente (worker do Temporal precisa do mesmo .env de apps/api).");
  return root;
}

interface StoredAttachment {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  storageKey: string;
  checksumSha256: string;
  scanStatus: "limpo" | "infectado" | "erro";
  scanError: string | null;
  /** `Content-ID` (sem `<>`) quando o e-mail referencia este anexo via `cid:` no HTML — ex. logo de assinatura embutido. Null para anexo "solto" comum. */
  contentId: string | null;
}

/**
 * Grava o anexo real no mesmo storage já usado por `documents` (Fase 6 do Gate F) e escaneia
 * com o MESMO ClamAV real — anexo de e-mail é conteúdo de origem externa não confiável, igual
 * a um upload de usuário, mesma disciplina de nunca pular antivírus.
 */
async function storeAndScanAttachment(organizationId: string, attachment: Attachment): Promise<StoredAttachment> {
  // Achado HIGH da revisão de segurança desta extensão: `attachment.filename` vem do header
  // `Content-Disposition` do e-mail, 100% controlado pelo remetente externo — NUNCA usar como
  // segmento de path (mesmo que `objectPath()` já rejeite `../` escapando o tenant, um
  // filename malicioso fazia `putObject` lançar SEM catch, abortando o ciclo de poll inteiro e
  // perdendo mensagens legítimas seguintes em silêncio). O nome original fica só na coluna
  // `file_name` (exibido/baixado por id, nunca usado como path).
  const storageKey = `communications/${randomUUID()}`;
  await putObject(getStorageRoot(), { organizationId, key: storageKey, data: attachment.content, declaredMimeType: attachment.contentType });
  const checksumSha256 = createHash("sha256").update(attachment.content).digest("hex");

  const containerName = process.env.CLAMAV_CONTAINER_NAME ?? "cmcrm-prod-clamav";
  try {
    const scan = await scanWithClamav(containerName, attachment.content);
    return {
      fileName: attachment.filename ?? "anexo",
      contentType: attachment.contentType,
      sizeBytes: attachment.content.length,
      storageKey,
      checksumSha256,
      scanStatus: scan.verdict === "clean" ? "limpo" : scan.verdict === "infected" ? "infectado" : "erro",
      scanError: scan.verdict === "infected" ? `arquivo infectado (${scan.signature ?? "assinatura desconhecida"})` : scan.verdict === "error" ? (scan.raw ?? "falha no scan") : null,
      contentId: attachment.cid ?? null,
    };
  } catch (err) {
    // Falha ao ESCANEAR (ClamAV indisponível) não é o mesmo que "escaneado e limpo" — nunca
    // libera download sem prova real de scan (mesma disciplina de `documents`).
    return {
      fileName: attachment.filename ?? "anexo",
      contentType: attachment.contentType,
      sizeBytes: attachment.content.length,
      storageKey,
      checksumSha256,
      scanStatus: "erro",
      contentId: attachment.cid ?? null,
      scanError: err instanceof Error ? err.message : "falha ao executar o scan de antivírus.",
    };
  }
}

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
        // Achado HIGH da revisão de segurança desta extensão: uma exceção ao processar UMA
        // mensagem (ex. anexo problemático) não pode abortar o restante do ciclo — mensagens
        // legítimas seguintes seriam perdidas em silêncio (last_synced_at avança de qualquer
        // forma no chamador, `runImapPoll`). Try/catch por UID: uma mensagem com falha real é
        // pulada (fica para o próximo poll, já que SEARCH SINCE tem granularidade de dia), as
        // demais continuam sendo processadas normalmente.
        try {
        const message = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
        if (!message || !message.source) continue;
        const parsed = await simpleParser(message.source);
        const messageId = parsed.messageId ?? message.envelope?.messageId ?? `imap-${connection.id}-${uid}`;
        const fromAddress = parsed.from?.value[0]?.address ?? message.envelope?.from?.[0]?.address;
        if (!fromAddress) continue;
        const fromName = parsed.from?.value[0]?.name ?? message.envelope?.from?.[0]?.name ?? null;
        const bodyText = parsed.text ?? parsed.subject ?? "(sem conteúdo)";
        // HTML sanitizado no servidor ANTES de qualquer persistência (email-sanitize.ts) —
        // "rich text"/HTML real do e-mail, nunca o texto puro só. Null quando o e-mail só tinha
        // texto puro (parsed.html vem `false`, não `undefined`, quando ausente).
        const bodyHtml = parsed.html ? sanitizeEmailHtml(parsed.html) : null;
        const occurredAt = (parsed.date ?? message.envelope?.date ?? new Date()).toISOString();

        // Anexos reais: grava no storage + escaneia com ClamAV real ANTES da transação (I/O
        // pesado não deve segurar uma transação de banco aberta) — mensagens 'related' (ex.
        // imagem embutida referenciada só por `cid:` dentro do próprio HTML) também entram como
        // anexo real, mesmo sem aparecer "solta" — o usuário ainda pode abri-la pela lista.
        const storedAttachments = await Promise.all((parsed.attachments ?? []).map((a) => storeAndScanAttachment(connection.organization_id, a)));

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

          const insertedMessage = await trx
            .insertInto("communication_messages")
            .values({
              organization_id: connection.organization_id,
              communication_id: communicationId,
              direction: "inbound",
              kind: "text",
              body: bodyText,
              body_html: bodyHtml,
              external_message_id: messageId,
              delivery_status: null,
              sent_at: occurredAt,
            })
            .returning("id")
            .executeTakeFirstOrThrow();

          for (const attachment of storedAttachments) {
            await trx
              .insertInto("communication_message_attachments")
              .values({
                organization_id: connection.organization_id,
                communication_message_id: insertedMessage.id,
                file_name: attachment.fileName,
                content_type: attachment.contentType,
                size_bytes: attachment.sizeBytes,
                storage_key: attachment.storageKey,
                checksum_sha256: attachment.checksumSha256,
                scan_status: attachment.scanStatus,
                scan_error: attachment.scanError,
                content_id: attachment.contentId,
              })
              .execute();
          }
          return true;
        });
        if (ingested) messagesIngested += 1;
        } catch (perMessageErr) {
          // Não aborta o ciclo — próximo UID continua sendo tentado normalmente.
          console.error(`[imap-sync] falha ao processar UID ${uid} da conexão ${connection.id}:`, perMessageErr instanceof Error ? perMessageErr.message : perMessageErr);
        }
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
