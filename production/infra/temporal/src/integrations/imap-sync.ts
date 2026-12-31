import { randomUUID, createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type Attachment } from "mailparser";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database } from "db";
import { decryptSecret, resolvePublicHost, protecaoImap, faltouProtecao, SEM_PROTECAO_DE_TRANSPORTE } from "integrations-security";
import { sanitizeEmailHtml } from "./email-sanitize.js";
import { putObject } from "../storage/filesystem-storage.js";
import { scanWithClamav } from "../scan/clamav-network-scan.js";
import { triggerCommunicationAgentRun } from "../ai/ai-agent-trigger.js";

/**
 * doc 12 §3 Fase 13 (Tema 3 da Fase 14) — domínios de webmail público NUNCA viram "empresa":
 * um remetente pessoa física em `alguem@gmail.com` não é uma empresa real, e resolver por
 * domínio literal juntaria remetentes de organizações totalmente diferentes sob a MESMA linha
 * de `companies` (colisão real, não hipotética — `gmail.com` sozinho cobre milhões de contas).
 * Lista fechada dos provedores mais comuns no mercado BR/global — e-mail desses domínios não
 * dispara resolução por domínio nem o agente de IA (sem empresa real para servir de alvo).
 */
// Fase 7 do doc 14 — exportado para `processReadAiMeetingActivity` (`activities.ts`) reusar a
// MESMA lista ao decidir se um domínio de participante do Read.ai pode virar match automático
// de empresa: um decisor pode gravar `alguem@gmail.com` no cadastro do Read.ai como participante
// externo tanto quanto num e-mail — a regra "webmail público nunca vira empresa" é a mesma nos
// dois canais, e duplicar a lista arriscaria os dois divergirem com o tempo.
export const PUBLIC_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.com.br",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
  "uol.com.br",
  "bol.com.br",
  "terra.com.br",
  "ig.com.br",
]);

/**
 * Achado ALTO da revisão de segurança desta fase: `From:` de um e-mail IMAP não é autenticado
 * pelo CMCRM em nenhum ponto do pipeline — um remetente pode forjar `From: alguem@dominio-
 * real.com` para tentar ser auto-linkado a uma empresa REAL já cadastrada e fazer o agente de
 * IA responder com contexto de negócio real (CNAE, contatos) a um remetente não verificado.
 * O servidor de e-mail recebedor (aqui, Gmail) já faz essa verificação e grava o resultado no
 * cabeçalho `Authentication-Results` de cada mensagem antes de entregá-la — reaproveitado
 * aqui (não uma verificação nova de SPF/DKIM/DMARC, que exigiria consulta DNS própria), só
 * para decidir se confiamos o suficiente no domínio para linkar a uma empresa JÁ EXISTENTE.
 * Pode haver mais de um cabeçalho (múltiplos saltos) — basta UM confirmar dkim=pass ou
 * spf=pass para considerar autenticado.
 */
function isSenderAuthenticated(headerValue: string | string[] | undefined): boolean {
  if (!headerValue) return false;
  const values = Array.isArray(headerValue) ? headerValue : [headerValue];
  return values.some((value) => /\b(dkim|spf)=pass\b/i.test(value));
}

/**
 * Fase 12 ampliada (09/08/2026) — threading real por RFC 5322 (`Message-ID`/`In-Reply-To`/
 * `References`) em vez do bug real anterior (agrupar SÓ por `contact_email`, misturando
 * assuntos diferentes da mesma pessoa na mesma "conversa" para sempre). Quando a raiz real
 * (via `external_thread_id`) não é encontrada — ex. a mensagem raiz nunca foi ingerida por
 * este sistema, ou o e-mail não tem nenhum header de threading — o fallback explícito é
 * contato + assunto normalizado (nunca silencioso, sempre logado, ver `threadMatchedBy`
 * abaixo). Remove prefixos empilhados ("Re: Re: Fwd: ...", incluindo variantes PT-BR
 * "Res:"/"Enc:" comuns em clientes de e-mail brasileiros) antes de comparar.
 */
const SUBJECT_PREFIX_RE = /^\s*(re|fwd?|res|enc)\s*:\s*/i;

function normalizeSubjectForThreading(subject: string): string {
  let current = subject.trim();
  let stripped = current.replace(SUBJECT_PREFIX_RE, "");
  while (stripped !== current) {
    current = stripped;
    stripped = current.replace(SUBJECT_PREFIX_RE, "");
  }
  return current.toLowerCase();
}

/**
 * doc 19 Fase 3 (A05/D08) — o cabeçalho SEMPRE chegou aqui: `simpleParser` entrega `to`/`cc`
 * em toda mensagem. O que faltava era persistir. Normaliza o que o `mailparser` devolve
 * (um `AddressObject`, uma lista deles, ou nada — depende de quantas vezes o header aparece
 * no e-mail) numa lista plana de `{ address, name }`, na ordem original.
 *
 * Devolve `[]` — nunca `null` — quando o header não existe: para uma mensagem que ESTE
 * código ingeriu, "não havia destinatário no cabeçalho" é um fato conhecido, e é diferente
 * de "esta mensagem é anterior à migration 0067", que é o que `null` significa na coluna.
 */
function addressListOf(field: AddressObject | AddressObject[] | undefined): Array<{ address: string; name: string | null }> {
  if (!field) return [];
  const objects = Array.isArray(field) ? field : [field];
  return objects
    .flatMap((object) => object.value)
    .filter((entry): entry is typeof entry & { address: string } => Boolean(entry.address))
    .map((entry) => ({ address: entry.address, name: entry.name?.trim() ? entry.name.trim() : null }));
}

/**
 * Achado MÉDIO da revisão de segurança desta fase: sem teto, qualquer um que conheça a caixa
 * monitorada pode enviar N e-mails de N domínios inventados e gerar N empresas-lixo + N
 * execuções REAIS e cobradas do agente de IA num único ciclo de poll — exaustão de orçamento
 * de IA da organização + poluição de dados. Teto real por organização/janela de tempo (mesmo
 * espírito de `IMPORT_MAX_ROWS_PER_FILE`/`SimpleRateLimitGuard`, sem tabela nova — conta
 * direto em `companies` pelo `origin` que só esta fase grava).
 */
const DRAFT_COMPANIES_PER_HOUR_LIMIT = 20;

async function draftCompanyRateLimitExceeded(trx: Transaction<Database>, organizationId: string): Promise<boolean> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recent = await trx
    .selectFrom("companies")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("organization_id", "=", organizationId)
    .where("origin", "=", "email-dominio-desconhecido")
    .where("created_at", ">=", oneHourAgo)
    .executeTakeFirst();
  return Number(recent?.count ?? 0) >= DRAFT_COMPANIES_PER_HOUR_LIMIT;
}

/**
 * Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026) — mesmo teto acima, MESMO
 * espírito, para o risco NOVO que esta correção introduz: antes, e-mail de webmail público
 * nunca chegava a disparar o agente de IA (a leitura inteira era descartada junto com a
 * resolução de empresa, que é o próprio defeito corrigido aqui). Agora toda thread nova de
 * webmail público dispara leitura real — e como webmail público nunca cria/atualiza uma linha
 * em `companies` (a proteção anticolisão de `resolveOrCreateCompanyByDomain` continua intacta),
 * `draftCompanyRateLimitExceeded` acima não vê essas execuções e não as conta. Conta direto em
 * `ai_runs` (mesma tabela que `triggerCommunicationAgentRun` grava, sem tabela nova) os
 * disparos do agente `comunicacao` SEM empresa como alvo (`target_type is null`) na última
 * hora — é exatamente o volume que um remetente malicioso/spam poderia inflar sem limite.
 */
const COMPANYLESS_AI_TRIGGERS_PER_HOUR_LIMIT = 20;

async function companylessAiTriggerRateLimitExceeded(trx: Transaction<Database>, organizationId: string): Promise<boolean> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recent = await trx
    .selectFrom("ai_runs")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("organization_id", "=", organizationId)
    .where("agent_key", "=", "comunicacao")
    .where("target_type", "is", null)
    .where("created_at", ">=", oneHourAgo)
    .executeTakeFirst();
  return Number(recent?.count ?? 0) >= COMPANYLESS_AI_TRIGGERS_PER_HOUR_LIMIT;
}

/**
 * Decisão 1 da Fase 13 (doc 12 §3, resolvida pela Fase 14 Tema 3): domínio do e-mail bate com
 * `companies.domain` já cadastrado → linka automático (SÓ quando o remetente passou por
 * autenticação real, `isSenderAuthenticated` — achado ALTO acima; sem isso, nunca linka a uma
 * empresa real, mesmo com domínio batendo, para não vazar contexto de negócio real a um
 * remetente forjado); domínio novo (e não-webmail-público) → cria Empresa RASCUNHO (nome a
 * partir do domínio, sujeito ao teto `draftCompanyRateLimitExceeded` acima) — nunca sobrescreve/
 * mescla uma empresa existente, nunca inventa CNPJ (enriquecimento real de CNPJ, Fase 15, só
 * tem efeito quando um CNPJ real é conhecido; a partir de domínio isolado nenhum CNPJ é
 * conhecido — achado real registrado no fechamento desta fase, não escondido). Retorna `null`
 * para domínio de webmail público (nenhuma empresa criada/linkada nesse caso).
 */
async function resolveOrCreateCompanyByDomain(
  trx: Transaction<Database>,
  organizationId: string,
  fromAddress: string,
  fromName: string | null,
  senderAuthenticated: boolean,
): Promise<string | null> {
  const domain = fromAddress.split("@")[1]?.toLowerCase().trim();
  if (!domain || PUBLIC_WEBMAIL_DOMAINS.has(domain)) return null;

  const existing = await trx.selectFrom("companies").select(["id"]).where("domain", "=", domain).executeTakeFirst();
  if (existing) return senderAuthenticated ? existing.id : null;

  if (await draftCompanyRateLimitExceeded(trx, organizationId)) {
    console.warn(`[imap-sync] limite de ${DRAFT_COMPANIES_PER_HOUR_LIMIT} Empresas Rascunho/hora atingido para a organização ${organizationId} — domínio '${domain}' não resolvido nesta mensagem.`);
    return null;
  }

  const inserted = await trx
    .insertInto("companies")
    .values({
      organization_id: organizationId,
      name: domain,
      domain,
      sector: "",
      type: "prospect",
      relationship_status: "Rascunho — criada automaticamente a partir de um e-mail recebido",
      origin: "email-dominio-desconhecido",
      next_action: fromName ? `Confirmar cadastro real (1º contato: ${fromName} <${fromAddress}>)` : `Confirmar cadastro real (1º contato: ${fromAddress})`,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return inserted.id;
}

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

  const clamavHost = process.env.CLAMAV_HOST || "clamav";
  const clamavPort = Number(process.env.CLAMAV_PORT) || 3310;
  try {
    const scan = await scanWithClamav(clamavHost, clamavPort, attachment.content);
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
  /** null = conexão compartilhada da organização; preenchido = pessoal de 1 usuário (migration 0017). Fase 21 (doc 12 §3): fallback de destinatário da notificação de "sincronização concluída/falhou" quando a thread ainda não tem `assignee_user_id`. */
  user_id: string | null;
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
    ...protecaoImap(connection.imap_host, connection.imap_use_tls),
    auth: { user: connection.username, pass: decryptSecret(connection.password_encrypted) },
    logger: false,
  });

  // Prova medida em produção (RestartCount alto no host de demo): ImapFlow é EventEmitter, e o
  // servidor derrubando a sessão emite 'error' na instância FORA da cadeia de promessas. Evento
  // 'error' sem listener é exceção não capturada no Node — mata o processo do worker inteiro
  // (Temporal) junto com qualquer atividade de IA em andamento. Registrado ANTES do connect()
  // para cobrir o ciclo de vida inteiro do client, inclusive o `logout()` do catch abaixo (que
  // também pode emitir 'error' numa sessão já degradada). Só registra o erro, nunca relança —
  // a falha real chega pela rejeição da promessa pendente (connect/getMailboxLock/search/fetch),
  // tratada no catch abaixo como já era.
  client.on("error", (err) => {
    console.error(`[imap-sync] erro na conexão IMAP da conexão ${connection.id}:`, err instanceof Error ? err.message : err);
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
        // Achado ALTO da revisão de segurança desta fase — ver `isSenderAuthenticated` acima.
        const senderAuthenticated = isSenderAuthenticated(parsed.headers.get("authentication-results") as string | string[] | undefined);
        // Fase 12 ampliada: primeira entrada de `References` é a raiz real da thread (ordem
        // cronológica ascendente por RFC 5322); na ausência dela, `In-Reply-To` é o melhor
        // palpite disponível; sem nenhum dos dois, esta mensagem É a raiz (thread nova).
        const referencesList = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
        const threadRootId: string | null = referencesList[0] ?? parsed.inReplyTo ?? null;
        const rawSubject: string | null = parsed.subject ?? null;
        // doc 19 Fase 3: De/Para/Cc REAIS desta mensagem, persistidos por mensagem (D08).
        const toAddresses = addressListOf(parsed.to);
        const ccAddresses = addressListOf(parsed.cc);
        const normalizedSubject: string | null = rawSubject ? normalizeSubjectForThreading(rawSubject) : null;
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

        const result = await withTenant(db, { organizationId: connection.organization_id }, async (trx) => {
          const existingMessage = await trx.selectFrom("communication_messages").select("id").where("external_message_id", "=", messageId).executeTakeFirst();
          if (existingMessage) return { ingested: false as const, newThreadCompanyId: null, communicationId: null, isNewThread: false, aiTriggerRateLimited: false };

          const preview = bodyText.length > 140 ? `${bodyText.slice(0, 140)}…` : bodyText;

          // Primária: raiz real via `external_thread_id` (cadeia RFC 5322). Fallback
          // explícito (não silencioso — logado em `threadMatchedBy`) para contato + assunto
          // normalizado quando a raiz não é conhecida por este sistema.
          let existingThread = threadRootId
            ? await trx
                .selectFrom("communications")
                .select(["id", "status", "assignee_user_id as assigneeUserId"])
                .where("channel", "=", "email")
                .where("contact_email", "=", fromAddress)
                .where("external_thread_id", "=", threadRootId)
                .orderBy("created_at", "desc")
                .limit(1)
                .executeTakeFirst()
            : undefined;
          let threadMatchedBy: "message-id" | "subject-fallback" | "novo" = existingThread ? "message-id" : "novo";
          if (!existingThread && normalizedSubject) {
            const candidates = await trx
              .selectFrom("communications")
              .select(["id", "status", "subject", "assignee_user_id as assigneeUserId"])
              .where("channel", "=", "email")
              .where("contact_email", "=", fromAddress)
              .orderBy("created_at", "desc")
              .limit(20)
              .execute();
            const match = candidates.find((c) => c.subject && normalizeSubjectForThreading(c.subject) === normalizedSubject);
            if (match) {
              existingThread = match;
              threadMatchedBy = "subject-fallback";
            }
          }
          console.info(`[imap-sync] mensagem ${messageId} (conexão ${connection.id}): thread resolvida por '${threadMatchedBy}'.`);

          let communicationId: string;
          let newThreadCompanyId: string | null = null;
          let aiTriggerRateLimited = false;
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
            // doc 12 §3 Fase 13 (Tema 3 da Fase 14) — resolução real por domínio SÓ na 1ª
            // mensagem de uma thread nova (mesma decisão 2 da fase: sem debounce adicional,
            // dispara uma vez por thread nova, nunca a cada resposta do mesmo contato).
            newThreadCompanyId = await resolveOrCreateCompanyByDomain(trx, connection.organization_id, fromAddress, fromName, senderAuthenticated);
            // Fase 14 Tema 3 (correção do descarte silencioso) — a IA lê e sugere SEMPRE que a
            // thread é nova, independente do domínio do remetente ter resolvido empresa
            // (`newThreadCompanyId` pode ficar `null` de propósito, por webmail público ou por
            // domínio novo sem empresa ainda — ver `resolveOrCreateCompanyByDomain`); o teto de
            // volume abaixo é o único motivo real para NÃO disparar uma thread nova.
            if (!newThreadCompanyId) {
              aiTriggerRateLimited = await companylessAiTriggerRateLimitExceeded(trx, connection.organization_id);
              if (aiTriggerRateLimited) {
                console.warn(`[imap-sync] limite de ${COMPANYLESS_AI_TRIGGERS_PER_HOUR_LIMIT} disparos de IA sem empresa/hora atingido para a organização ${connection.organization_id} — mensagem de '${fromAddress}' ingerida normalmente, agente 'comunicacao' não disparado nesta execução.`);
              }
            }
            communicationId = randomUUID();
            await trx
              .insertInto("communications")
              .values({
                id: communicationId,
                organization_id: connection.organization_id,
                channel: "email",
                contact_email: fromAddress,
                contact_name: fromName,
                company_id: newThreadCompanyId,
                status: "aguardando_humano",
                last_message_at: occurredAt,
                last_message_preview: preview,
                // Fase 12 ampliada: raiz real da thread para casar replies futuros via
                // `external_thread_id` (mesmo quando a raiz em si não foi ingerida por nós —
                // `threadRootId` referenciado pela mensagem atual já serve de chave estável).
                external_thread_id: threadRootId ?? messageId,
                subject: rawSubject,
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
              // doc 19 Fase 3 (A05): a anatomia da mensagem. `Cco` fica null de propósito —
              // um e-mail recebido nunca revela quem o remetente pôs em cópia oculta, e
              // gravar `[]` ali afirmaria que conferimos e não havia ninguém.
              from_address: fromAddress,
              from_name: fromName,
              to_addresses: JSON.stringify(toAddresses),
              cc_addresses: JSON.stringify(ccAddresses),
              subject: rawSubject,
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

          // Fase 21 (doc 12 §3, Tema 8 Parte B) — "comunicação inbound nova" real. Destinatário:
          // responsável já atribuído à thread > dono da conexão pessoal (`connection.user_id`)
          // > todo `org_admin` (conexão compartilhada da organização, sem responsável ainda).
          const notificationInput = {
            organization_id: connection.organization_id,
            kind: "comunicacao_inbound",
            title: `Novo e-mail de ${fromName ?? fromAddress}`,
            body: preview,
            route: `/app/communications?communicationId=${communicationId}`,
            source_table: "communications",
            source_id: communicationId,
          };
          const recipientUserId = existingThread?.assigneeUserId ?? connection.user_id;
          if (recipientUserId) {
            await trx.insertInto("notifications").values({ ...notificationInput, user_id: recipientUserId }).execute();
          } else {
            const admins = await trx.selectFrom("users").select("id").where("role", "=", "org_admin").execute();
            if (admins.length > 0) {
              await trx.insertInto("notifications").values(admins.map((admin) => ({ ...notificationInput, user_id: admin.id }))).execute();
            }
          }

          return { ingested: true as const, newThreadCompanyId, communicationId, isNewThread: !existingThread, aiTriggerRateLimited };
        });
        if (result.ingested) {
          messagesIngested += 1;
          // Disparo real DEPOIS do commit (nunca dentro da transação — iniciar um workflow é
          // um efeito colateral externo, só deve acontecer se a mensagem realmente ficou
          // persistida) — melhor esforço, nunca aborta o ciclo de ingestão (ver `ai-agent-
          // trigger.ts`). Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026): o
          // disparo do agente `comunicacao` deixou de depender de `newThreadCompanyId` — a
          // pergunta "de qual empresa é este e-mail?" (resolução automática, bloqueio de
          // webmail público MANTIDO) e a pergunta "este e-mail contém uma oportunidade?" (leitura
          // da IA) são independentes; só a 2ª pergunta é decidida aqui. Continua disparando
          // NO MÁXIMO uma vez por thread nova (`isNewThread`, nunca a cada resposta do mesmo
          // contato — decisão 2 da Fase 13, preservada), e nunca quando o teto de volume acima
          // (`aiTriggerRateLimited`) foi atingido. `newThreadCompanyId` (pode ser `null`) vai
          // como alvo quando existir; sem empresa, a execução roda sem alvo de entidade (mesmo
          // padrão já usado pelo agente `analise-ia`) e a sugestão que ela propuser nasce sem
          // empresa vinculada — o humano é quem preenche depois.
          if (result.isNewThread && !result.aiTriggerRateLimited) {
            await triggerCommunicationAgentRun(
              db,
              connection.organization_id,
              result.newThreadCompanyId ? "company" : null,
              result.newThreadCompanyId,
              result.communicationId ?? null,
            );
          }
        }
        } catch (perMessageErr) {
          // Não aborta o ciclo — próximo UID continua sendo tentado normalmente.
          // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
          console.error(`[imap-sync] falha ao processar UID ${uid} da conexão ${connection.id}:`, perMessageErr instanceof Error ? perMessageErr.message : perMessageErr);
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
    return { connectionId: connection.id, messagesIngested, status: "conectado", errorMessage: null };
  } catch (err) {
    // `client.usable` (ImapFlow) é o sinal real de sessão aberta — chamar `logout()` numa
    // conexão que nunca abriu (ou que já morreu) é o que produzia "AuthenticationFailure:
    // Already logged out"/"Error: Connection not available", mascarando o erro original.
    if (client.usable) {
      try {
        await client.logout();
      } catch {
        // melhor-esforço — a sessão pode degradar entre a checagem e a chamada.
      }
    }
    return { connectionId: connection.id, messagesIngested, status: "erro", errorMessage: faltouProtecao(err) ? SEM_PROTECAO_DE_TRANSPORTE : err instanceof Error ? err.message : "falha desconhecida ao sincronizar." };
  }
}
