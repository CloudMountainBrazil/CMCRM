import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import type { CustomEmailConnectionDto } from "./dto/custom-email-connection.dto.js";
import { resolvePublicHost, UnsafeHostError } from "integrations-security";

export class CustomEmailConnectionError extends Error {
  constructor(
    public readonly channel: "imap" | "smtp",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Fase 12 (doc 12): traduz erros reais de rede/protocolo/autenticação (código Node, texto de
 * resposta do servidor IMAP/SMTP) em mensagens específicas — nunca um "falha ao conectar"
 * genérico (regra explícita do prompt desta fase: "erro real e específico por tipo de falha").
 */
export function describeError(err: unknown): string {
  const code = (err as { code?: string } | undefined)?.code;
  const authFailed = (err as { authenticationFailed?: boolean } | undefined)?.authenticationFailed;
  const responseText = (err as { responseText?: string } | undefined)?.responseText;
  if (authFailed || code === "EAUTH" || (responseText && /invalid|auth/i.test(responseText))) {
    return "credenciais inválidas (usuário ou senha incorretos).";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return "host não encontrado — verifique o endereço do servidor.";
  if (code === "ECONNREFUSED")
    return "conexão recusada pela porta informada — verifique host/porta.";
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT")
    return "tempo esgotado ao conectar — host/porta pode estar incorreto ou bloqueado por firewall.";
  if (
    code === "ECONNRESET" ||
    code === "EPROTO" ||
    /ssl|tls|certificate/i.test((err as Error)?.message ?? "")
  ) {
    return "conexão TLS recusada pelo servidor — confira se a opção de TLS/SSL está correta para esta porta.";
  }
  return err instanceof Error ? err.message : "falha desconhecida ao conectar.";
}

/**
 * Handshake IMAP real (login + logout, nenhuma mensagem lida) — só valida que a credencial
 * abre uma sessão de verdade antes de qualquer persistência (regra explícita do prompt desta
 * fase: nunca um "conectado" otimista sem testar).
 */
async function testImap(dto: CustomEmailConnectionDto): Promise<void> {
  let resolvedIp: string;
  try {
    resolvedIp = await resolvePublicHost(dto.imapHost);
  } catch (err) {
    throw new CustomEmailConnectionError(
      "imap",
      err instanceof UnsafeHostError ? err.message : "não foi possível resolver o host informado.",
    );
  }
  const client = new ImapFlow({
    host: resolvedIp,
    port: dto.imapPort,
    secure: dto.imapUseTls,
    // `servername` mantém a validação de certificado TLS contra o hostname ORIGINAL (não o IP
    // resolvido) — sem isso, servidores com SNI/certificado por nome quebrariam mesmo sendo
    // hosts públicos legítimos.
    tls: dto.imapUseTls ? { servername: dto.imapHost } : undefined,
    auth: { user: dto.username, pass: dto.password },
    logger: false,
  });
  // Mesmo defeito e mesmo conserto de `imap-sync.ts` (`syncCustomEmailConnection`): ImapFlow é
  // EventEmitter e emite 'error' fora da cadeia de promessas quando a sessão cai — sem listener,
  // isso mata o processo da API inteiro, não só este teste de conexão. Só registra, nunca relança.
  client.on("error", (err) => {
    console.error(
      `[custom-email-client] erro na conexão IMAP de teste (${dto.imapHost}):`,
      err instanceof Error ? err.message : err,
    );
  });
  try {
    await client.connect();
  } catch (err) {
    throw new CustomEmailConnectionError("imap", describeError(err));
  } finally {
    // `client.usable` é o sinal real de sessão aberta — logout() incondicional numa conexão que
    // nunca abriu (ou já morreu) é o que produzia erro secundário mascarando o original.
    if (client.usable) {
      try {
        await client.logout();
      } catch {
        // logout melhor-esforço — a sessão pode degradar entre a checagem e a chamada.
      }
    }
  }
}

/** `nodemailer.verify()` faz um handshake SMTP real (EHLO + AUTH), sem enviar mensagem nenhuma. */
async function testSmtp(dto: CustomEmailConnectionDto): Promise<void> {
  let resolvedIp: string;
  try {
    resolvedIp = await resolvePublicHost(dto.smtpHost);
  } catch (err) {
    throw new CustomEmailConnectionError(
      "smtp",
      err instanceof UnsafeHostError ? err.message : "não foi possível resolver o host informado.",
    );
  }
  const transport = nodemailer.createTransport({
    host: resolvedIp,
    port: dto.smtpPort,
    secure: dto.smtpUseTls,
    tls: dto.smtpUseTls ? { servername: dto.smtpHost } : undefined,
    auth: { user: dto.username, pass: dto.password },
  });
  try {
    await transport.verify();
  } catch (err) {
    throw new CustomEmailConnectionError("smtp", describeError(err));
  } finally {
    transport.close();
  }
}

/** Testa IMAP e SMTP de verdade, nessa ordem — para no primeiro que falhar (erro já identifica de qual canal é). */
export async function testCustomEmailConnection(dto: CustomEmailConnectionDto): Promise<void> {
  await testImap(dto);
  await testSmtp(dto);
}
