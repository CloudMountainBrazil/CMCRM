import { isIP } from "node:net";

/**
 * Proteção de transporte do e-mail: sempre exigida. Sem TLS desde o início, o servidor precisa
 * aceitar STARTTLS; senão a conexão falha antes da senha. O certificado é conferido contra o NOME
 * configurado, mesmo quando a conexão vai ao IP já validado.
 */
export const SEM_PROTECAO_DE_TRANSPORTE =
  "o servidor de e-mail não oferece conexão protegida (TLS ou STARTTLS). O CMCRM não envia senha nem mensagem em claro: ajuste o servidor ou a porta.";

const nome = (host: string) => (isIP(host) ? undefined : { servername: host });

export const protecaoSmtp = (host: string, tlsDesdeOInicio: boolean) => ({
  secure: tlsDesdeOInicio,
  requireTLS: !tlsDesdeOInicio,
  tls: nome(host),
});

export const protecaoImap = (host: string, tlsDesdeOInicio: boolean) => ({
  secure: tlsDesdeOInicio,
  ...(tlsDesdeOInicio ? {} : { doSTARTTLS: true }),
  tls: nome(host),
});

/** O erro do nodemailer (`ETLS`) ou do ImapFlow (`tlsFailed`) quando não há como proteger. */
export const faltouProtecao = (err: unknown): boolean => {
  const e = err as { code?: string; tlsFailed?: boolean } | null | undefined;
  return e?.code === "ETLS" || e?.tlsFailed === true;
};
