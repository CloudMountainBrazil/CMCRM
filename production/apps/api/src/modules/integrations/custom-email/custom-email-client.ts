import nodemailer from "nodemailer";
import type { OrganizationSmtpDto } from "./dto/custom-email-connection.dto.js";
import {
  faltouProtecao,
  protecaoSmtp,
  resolvePublicHost,
  SEM_PROTECAO_DE_TRANSPORTE,
  UnsafeHostError,
} from "integrations-security";

export class CustomEmailConnectionError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * Fase 12 (doc 12): traduz erros reais de rede/protocolo/autenticação (código Node, texto de
 * resposta do servidor SMTP) em mensagens específicas — nunca um "falha ao conectar"
 * genérico (regra explícita do prompt desta fase: "erro real e específico por tipo de falha").
 */
export function describeError(err: unknown): string {
  const code = (err as { code?: string } | undefined)?.code;
  const authFailed = (err as { authenticationFailed?: boolean } | undefined)?.authenticationFailed;
  const responseText = (err as { responseText?: string } | undefined)?.responseText;
  if (faltouProtecao(err)) return SEM_PROTECAO_DE_TRANSPORTE;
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

/** `nodemailer.verify()` faz um handshake SMTP real (EHLO + AUTH), sem enviar mensagem nenhuma. */
export async function testSmtpConnection(
  dto: OrganizationSmtpDto & { password: string },
): Promise<void> {
  let resolvedIp: string;
  try {
    resolvedIp = await resolvePublicHost(dto.smtpHost);
  } catch (err) {
    throw new CustomEmailConnectionError(
      err instanceof UnsafeHostError ? err.message : "não foi possível resolver o host informado.",
    );
  }
  const transport = nodemailer.createTransport({
    host: resolvedIp,
    port: dto.smtpPort,
    ...protecaoSmtp(dto.smtpHost, dto.smtpUseTls),
    auth: { user: dto.username, pass: dto.password },
  });
  try {
    await transport.verify();
  } catch (err) {
    throw new CustomEmailConnectionError(describeError(err));
  } finally {
    transport.close();
  }
}
