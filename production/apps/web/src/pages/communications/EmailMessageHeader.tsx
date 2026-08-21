import { useState } from "react";
import type { CommunicationMessageDto, EmailAddressDto } from "../../api/communications.js";
import { formatEventDateTimeLong } from "../../shared/datetime.js";

/**
 * Fase 3 do doc 19 — o cabeçalho que qualquer cliente de e-mail tem e esta tela não tinha:
 * de quem veio, para quem foi, quem estava em cópia.
 *
 * A regra que define o componente inteiro: **`null` é "não sabemos", `[]` é "não havia
 * ninguém"** (ver a migration `0067_message_email_headers`). Mensagem ingerida antes de a
 * coluna existir tem tudo `null`, e nesse caso o cabeçalho DIZ que não sabe, em vez de
 * mostrar "Para: —" como se tivesse conferido. É a metade do entregável que o D08 pede em
 * voz alta: as 12 threads que já existem ficam sem cabeçalho até a próxima sincronização.
 */

export function formatEmailAddress(entry: EmailAddressDto): string {
  const name = entry.name?.trim();
  return name && name !== entry.address ? `${name} <${entry.address}>` : entry.address;
}

function formatAddressList(entries: EmailAddressDto[]): string {
  return entries.map(formatEmailAddress).join(", ");
}

/** Iniciais para o disco do remetente — nome quando houver, senão as duas primeiras letras do endereço. */
function initialsOf(label: string): string {
  const parts = (label.split("<")[0] ?? label).trim().split(" ").filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return label.slice(0, 2).toUpperCase();
}

function HeaderRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <span className="w-9 flex-shrink-0 font-sans text-[11px] text-text-muted">{label}</span>
      <span className="min-w-0 flex-1 break-words font-sans text-[11px] text-text-soft">
        {value}
      </span>
    </div>
  );
}

/**
 * Quem escreveu esta mensagem, em uma linha. Prefere o remetente REAL registrado por
 * mensagem; só cai no contato da thread (ou no autor interno) quando a mensagem não tem
 * cabeçalho — e, quando cai, o aviso abaixo explica por quê.
 */
function senderLabel(
  message: CommunicationMessageDto,
  fallbackContactName: string | null,
  fallbackContactEmail: string | null,
): string {
  if (message.fromAddress) {
    // O envio sai da conexão SMTP sem nome exibido (`from_name` fica null de propósito, ver
    // o serviço). Quem escreveu continua sendo dado do CRM — e é o nome que a pessoa do
    // outro lado da mesa reconhece, então ele entra aqui em vez de deixar só o endereço.
    const name = message.fromName ?? (message.direction === "outbound" ? message.authorName : null);
    return formatEmailAddress({ address: message.fromAddress, name });
  }
  if (message.direction === "inbound") {
    return fallbackContactName ?? fallbackContactEmail ?? "Contato";
  }
  return message.authorName ?? "Você";
}

function RecipientsBlock({
  to,
  cc,
  bcc,
  assuntoProprio,
}: {
  to: EmailAddressDto[];
  cc: EmailAddressDto[];
  bcc: EmailAddressDto[];
  assuntoProprio: string | null;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <div className="flex flex-col gap-0.5" data-testid="email-message-recipients">
      <HeaderRow
        label="Para"
        value={to.length > 0 ? formatAddressList(to) : "nenhum destinatário no cabeçalho"}
      />
      {cc.length > 0 ? <HeaderRow label="Cc" value={formatAddressList(cc)} /> : null}
      {detailsOpen ? (
        <>
          {cc.length === 0 ? <HeaderRow label="Cc" value="ninguém em cópia" /> : null}
          {bcc.length > 0 ? <HeaderRow label="Cco" value={formatAddressList(bcc)} /> : null}
          {assuntoProprio ? <HeaderRow label="Assunto" value={assuntoProprio} /> : null}
        </>
      ) : null}
      <button
        type="button"
        onClick={() => setDetailsOpen((open) => !open)}
        className="-my-1 self-start py-1 font-sans text-[11px] text-accent hover:underline"
        data-testid="email-header-details-toggle"
        aria-expanded={detailsOpen}
      >
        {detailsOpen ? "Menos detalhes" : "Mais detalhes"}
      </button>
    </div>
  );
}

export function EmailMessageHeader({
  message,
  contactName,
  contactEmail,
  threadSubject,
}: {
  message: CommunicationMessageDto;
  contactName: string | null;
  contactEmail: string | null;
  threadSubject: string | null;
}) {
  const sender = senderLabel(message, contactName, contactEmail);
  // `null` nas TRÊS listas + remetente ausente = mensagem anterior à migration 0067. Uma
  // mensagem sincronizada depois dela sempre tem ao menos `from_address` e `to_addresses`
  // gravados (`[]` quando o e-mail não trazia destinatário no header, o que é raro e real).
  const semCabecalho =
    message.fromAddress === null && message.toAddresses === null && message.ccAddresses === null;
  const to = message.toAddresses ?? [];
  const cc = message.ccAddresses ?? [];
  const bcc = message.bccAddresses ?? [];
  // O assunto por mensagem só vira linha própria quando difere do assunto da thread — repetir
  // o mesmo texto que já está no topo do leitor é ruído em toda mensagem da conversa.
  const assuntoProprio =
    message.subject && message.subject !== threadSubject ? message.subject : null;

  return (
    <div className="mb-2 flex flex-col gap-1.5" data-testid="email-message-header">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-mist font-sans text-[10px] font-bold text-accent">
            {initialsOf(sender)}
          </span>
          <span
            className="min-w-0 truncate font-sans text-[12px] font-semibold text-text"
            data-testid="email-message-from"
            title={sender}
          >
            {sender}
          </span>
        </div>
        <span className="flex-shrink-0 font-sans text-[11px] text-text-muted">
          {formatEventDateTimeLong(message.sentAt)}
          {message.deliveryStatus ? ` · ${message.deliveryStatus}` : ""}
        </span>
      </div>

      {semCabecalho ? (
        <p
          className="rounded bg-neutral-50 px-2 py-1 font-sans text-[11px] text-text-muted"
          data-testid="email-header-unavailable"
        >
          Remetente e destinatários não foram registrados nesta mensagem — ela entrou antes de o
          CMCRM guardar o cabeçalho do e-mail. A próxima sincronização da caixa traz De, Para e Cc
          reais.
        </p>
      ) : (
        <RecipientsBlock to={to} cc={cc} bcc={bcc} assuntoProprio={assuntoProprio} />
      )}
    </div>
  );
}
