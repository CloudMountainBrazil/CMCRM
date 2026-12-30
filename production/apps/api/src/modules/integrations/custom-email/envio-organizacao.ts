import nodemailer from "nodemailer";
import { withTenant, type Database } from "db";
import { decryptSecret, resolvePublicHost, sendMail } from "integrations-security";
import type { Kysely } from "kysely";

/** A linha do servidor de envio da organização (`user_id` nulo). */
export interface ServidorDeEnvio {
  smtp_host: string;
  smtp_port: number;
  smtp_use_tls: boolean;
  username: string;
  password_encrypted: string;
}

export interface MensagemDaOrganizacao {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function lerServidorDeEnvio(
  db: Kysely<Database>,
  organizationId: string,
): Promise<ServidorDeEnvio | undefined> {
  return withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("integration_custom_email_connections")
      .select(["smtp_host", "smtp_port", "smtp_use_tls", "username", "password_encrypted"])
      .where("user_id", "is", null)
      .executeTakeFirst(),
  );
}

/** Revalida o host a cada envio (anti DNS rebinding), como os demais envios do produto. */
export async function enviarPelaOrganizacao(
  servidor: ServidorDeEnvio,
  mensagem: MensagemDaOrganizacao,
): Promise<void> {
  const ip = await resolvePublicHost(servidor.smtp_host);
  const transporte = nodemailer.createTransport({
    host: ip,
    port: servidor.smtp_port,
    secure: servidor.smtp_use_tls,
    tls: servidor.smtp_use_tls ? { servername: servidor.smtp_host } : undefined,
    auth: { user: servidor.username, pass: decryptSecret(servidor.password_encrypted) },
  });
  try {
    await sendMail(transporte, { from: servidor.username, ...mensagem });
  } finally {
    transporte.close();
  }
}
