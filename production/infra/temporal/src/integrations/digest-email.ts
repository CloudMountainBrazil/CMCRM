import nodemailer from "nodemailer";
import { decryptSecret } from "./token-crypto.js";
import { resolvePublicHost } from "./host-guard.js";

/**
 * Fase 7 do doc 14 — digest proativo por e-mail. Duplicado deliberadamente do ramo de envio
 * SMTP de `apps/api/src/modules/communications/communications.service.ts#sendMessage` (mesmo
 * motivo de `token-crypto.ts`: dois processos independentemente deployáveis, sem pacote de
 * workspace compartilhado para lógica de negócio) — MESMA revalidação anti-DNS-rebinding
 * (`resolvePublicHost` a cada envio, nunca confia no host salvo) e MESMA decifra de senha
 * (`decryptSecret`), já existentes neste worker por causa do polling IMAP (`imap-sync.ts`).
 *
 * O digest NÃO é uma resposta dentro de uma thread de `communications` — é notificação de
 * sistema, então esta função nunca grava `communication_messages`, só envia via o transport
 * diretamente (diferente do serviço da API, que persiste a mensagem enviada na thread).
 */
export interface DigestEmailConnection {
  smtpHost: string;
  smtpPort: number;
  smtpUseTls: boolean;
  username: string;
  passwordEncrypted: string;
}

export interface SendDigestEmailInput {
  connection: DigestEmailConnection;
  to: string;
  toName: string | null;
  lines: string[];
}

function buildDigestBody(toName: string | null, lines: string[]): { text: string; html: string } {
  const greeting = toName ? `Bom dia, ${toName}.` : "Bom dia.";
  const bulletsText = lines.map((line) => `- ${line}`).join("\n");
  const bulletsHtml = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const text = `${greeting}\n\nSeu resumo do dia no CMCRM:\n\n${bulletsText}\n\nAbra o Meu Dia para ver os detalhes e agir sobre cada ponto.`;
  const html = `<p>${escapeHtml(greeting)}</p><p>Seu resumo do dia no CMCRM:</p><ul>${bulletsHtml}</ul><p>Abra o Meu Dia para ver os detalhes e agir sobre cada ponto.</p>`;
  return { text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Erro real e visível, nunca finge sucesso (doc 00 §5 regra 7) — o chamador decide como registrar/pular. */
export async function sendDigestEmail(input: SendDigestEmailInput): Promise<{ messageId: string | null }> {
  const resolvedIp = await resolvePublicHost(input.connection.smtpHost);
  const transport = nodemailer.createTransport({
    host: resolvedIp,
    port: input.connection.smtpPort,
    secure: input.connection.smtpUseTls,
    tls: input.connection.smtpUseTls ? { servername: input.connection.smtpHost } : undefined,
    auth: { user: input.connection.username, pass: decryptSecret(input.connection.passwordEncrypted) },
  });
  const { text, html } = buildDigestBody(input.toName, input.lines);
  try {
    const info = await transport.sendMail({
      from: input.connection.username,
      to: input.to,
      subject: "Seu resumo do dia — CMCRM",
      text,
      html,
    });
    return { messageId: info.messageId ?? null };
  } finally {
    transport.close();
  }
}
