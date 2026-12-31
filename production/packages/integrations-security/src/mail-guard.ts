/**
 * S-INV-02 (decisão do dono, 06/12/2026): trava de destinatário no ENVIO de e-mail do produto.
 *
 * Os cinco pontos de envio (resposta de comunicação, resposta no fluxo de comunicação, e-mail de
 * marco do PreSales, resumo diário e ação `enviar_email` da automação) chamam `sendMail` daqui, e
 * não `transport.sendMail` direto. A lista de domínios permitidos vem da variável
 * `CMCRM_MAIL_ALLOWED_RECIPIENT_DOMAINS` (vírgula ou espaço; ex.: `cloudmountain.com.br`). Vazia ou
 * ausente = comportamento de sempre (nenhuma trava): a trava é opt-in por ambiente, para demo e
 * dev nunca escreverem para fora por acidente; produção real deixa a variável vazia.
 *
 * Com a lista preenchida, TODO destinatário (`to`, `cc`, `bcc` e `envelope.to`) tem de ser de um
 * domínio da lista (o próprio ou subdomínio). Endereço que não se consegue interpretar também é
 * recusado (falha fechada). A mensagem não sai: a recusa acontece antes de `transport.sendMail`.
 *
 * ATENÇÃO — relay interno: esta trava restringe o DESTINATÁRIO. O DESTINO DA CONEXÃO continua
 * sendo decidido por `resolvePublicHost`, que recusa host em rede privada (192.168.x, 10.x, etc.).
 * Portanto um relay SMTP interno por IP privado é barrado pelo próprio produto, com ou sem esta
 * variável; para usar relay interno o relay precisa ter nome que resolva a IP público, ou a
 * exceção de host tem de ser tratada em decisão própria (não existe hoje). O bloqueio da saída
 * 25/465/587/2525 no host (infra, 07/12/2026) continua sendo a barreira de rede; esta é a do produto.
 */
import { faltouProtecao, SEM_PROTECAO_DE_TRANSPORTE } from "./mail-transport.js";

export const MAIL_ALLOWLIST_ENV = "CMCRM_MAIL_ALLOWED_RECIPIENT_DOMAINS";

export class MailRecipientBlockedError extends Error {
  constructor(domain: string | null) {
    super(
      domain
        ? `destinatário de domínio não permitido neste ambiente (${domain}).`
        : "destinatário não reconhecido; o envio é restrito a domínios permitidos neste ambiente.",
    );
    this.name = "MailRecipientBlockedError";
  }
}

/** Interpreta a variável: domínios em minúsculas, sem `@` nem `*.` na frente, sem repetição. */
export function parseMailAllowlist(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const item of raw.split(/[\s,;]+/)) {
    const d = item
      .trim()
      .toLowerCase()
      .replace(/^\*?\.?/, "")
      .replace(/^@/, "");
    if (d) out.add(d);
  }
  return [...out];
}

type Recipient = string | { name?: string; address?: string } | undefined | null;
type RecipientField = Recipient | Recipient[];

function* addressesOf(field: RecipientField): Generator<string | null> {
  if (field === undefined || field === null) return;
  if (Array.isArray(field)) {
    for (const f of field) yield* addressesOf(f);
    return;
  }
  if (typeof field === "object") {
    yield field.address ?? null;
    return;
  }
  // "Nome <a@b.com>, c@d.com": extrai o que está entre <> ou o item inteiro, por vírgula/ponto e vírgula
  // fora de aspas.
  let atual = "";
  let aspas = false;
  const partes: string[] = [];
  for (const ch of field) {
    if (ch === '"') aspas = !aspas;
    if ((ch === "," || ch === ";") && !aspas) {
      partes.push(atual);
      atual = "";
    } else atual += ch;
  }
  partes.push(atual);
  for (const p of partes) {
    const t = p.trim();
    if (!t) continue;
    const m = /<([^<>]+)>\s*$/.exec(t);
    yield (m ? m[1]! : t).trim();
  }
}

function domainOf(address: string | null): string | null {
  if (!address) return null;
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  const d = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
  return /^[a-z0-9.-]+$/.test(d) && !d.includes("..") ? d : null;
}

/** Lança `MailRecipientBlockedError` se algum destinatário estiver fora da lista. Lista vazia = não faz nada. */
export function assertRecipientsAllowed(
  fields: RecipientField[],
  allowlist: readonly string[],
): void {
  if (allowlist.length === 0) return;
  for (const field of fields) {
    for (const address of addressesOf(field)) {
      const domain = domainOf(address);
      if (!domain) throw new MailRecipientBlockedError(null);
      if (!allowlist.some((d) => domain === d || domain.endsWith(`.${d}`))) {
        throw new MailRecipientBlockedError(domain);
      }
    }
  }
}

export interface MailMessageLike {
  to?: RecipientField;
  cc?: RecipientField;
  bcc?: RecipientField;
  envelope?: { to?: RecipientField } | false;
}

/**
 * Aceita qualquer transporte com `sendMail` (inclusive o `Mail` do nodemailer, que tem sobrecarga
 * com callback); este pacote não depende do nodemailer. A chamada é sempre a de promessa.
 */
export interface MailTransportLike {
  sendMail: (message: never, ...rest: never[]) => unknown;
}

export interface MailSendResult {
  messageId?: string;
}

/**
 * Único caminho de envio do produto. `allowlist` explícita vale em teste; em produção vem do
 * ambiente. Recusa ANTES de tocar o transporte.
 */
export async function sendMail<M extends MailMessageLike>(
  transport: MailTransportLike,
  message: M,
  opts: { allowlist?: readonly string[]; env?: NodeJS.ProcessEnv } = {},
): Promise<MailSendResult> {
  const allowlist =
    opts.allowlist ?? parseMailAllowlist((opts.env ?? process.env)[MAIL_ALLOWLIST_ENV]);
  assertRecipientsAllowed(
    [message.to, message.cc, message.bcc, message.envelope ? message.envelope.to : undefined],
    allowlist,
  );
  try {
    return (await (transport.sendMail as (m: M) => Promise<MailSendResult>)(message)) ?? {};
  } catch (err) {
    if (faltouProtecao(err)) throw new Error(SEM_PROTECAO_DE_TRANSPORTE, { cause: err });
    throw err;
  }
}
