import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { usePodeEscrever } from "../../shared/permissao.js";
import { ApiError } from "../../api/client.js";
import {
  downloadOpportunityMessageAttachment,
  getOpportunityMessages,
  sendOpportunityMessage,
  type OpportunityMessageAttachmentDto,
  type OpportunityMessageAttachmentStatus,
  type OpportunityMessageDto,
  type OpportunityMessageSenderSide,
  type OpportunityMessageThreadDto,
} from "../../api/opportunity-messaging.js";
import { formatTimestamp } from "../communications/communications-shared.js";
import { formatFileSize } from "../../shared/number.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { useOpportunityMessagingLiveUpdates } from "./useOpportunityMessagingLiveUpdates.js";
import { BotaoArquivo } from "../../shared/BotaoArquivo.js";

/**
 * F5 — a aba "Mensagens" da Oportunidade 360: mensageria interna Comercial↔PreSales, casca
 * visual reaproveitada de `CommunicationsQueueView`/`communications-shared.tsx` (bolha de
 * mensagem, anexo com rótulo de scan, canal de push), mas SEM os tipos de contato externo
 * (`CommunicationDto`/`CommunicationMessageDto` têm `contactPhone` obrigatório, que não faz
 * sentido para uma thread interna entre times).
 *
 * `OpportunityMessageAttachmentDto.status` ('processando'/'limpo'/'infectado'/'falha') não bate
 * 1:1 com `CommunicationMessageAttachmentDto.scanStatus` ('pendente'/'limpo'/'infectado'/'erro')
 * — nem o nome do campo, nem os valores, nem o tipo de `sizeBytes` (aqui é `number`, lá é
 * `string`). Em vez de mapear um DTO no outro só para reaproveitar o componente
 * `MessageAttachments` pronto, este arquivo escreve seu próprio rótulo
 * (`ATTACHMENT_STATUS_LABEL`) e sua própria lista de anexos (`MessageAttachmentsList`) — mapear
 * esconderia a diferença real de contrato atrás de uma tradução silenciosa, e o componente é
 * pequeno o bastante para não valer a indireção. `formatTimestamp` (mesma função,
 * `formatEventDateTime`) é reaproveitado direto, porque data é data nos dois módulos.
 */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Estado vazio local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

/** Pilha de linhas de carregamento local — mesma anatomia do `SkeletonStack` do pacote
 * compartilhado, sem o import. */
function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

const ATTACHMENT_STATUS_LABEL: Record<OpportunityMessageAttachmentStatus, string> = {
  processando: "verificando…",
  limpo: "verificado",
  infectado: "bloqueado (infectado)",
  falha: "bloqueado (falha no scan)",
};

async function handleDownloadAttachment(
  messageId: string,
  attachment: OpportunityMessageAttachmentDto,
): Promise<string | null> {
  try {
    const { blob, fileName } = await downloadOpportunityMessageAttachment(messageId, attachment.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    return null;
  } catch (err) {
    return err instanceof ApiError ? err.message : "Não foi possível baixar o anexo.";
  }
}

function MessageAttachmentsList({
  messageId,
  attachments,
}: {
  messageId: string;
  attachments: OpportunityMessageAttachmentDto[];
}) {
  const [erroDeDownload, setErroDeDownload] = useState<string | null>(null);
  if (attachments.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-black/10 pt-2">
      {erroDeDownload ? <InlineError message={erroDeDownload} /> : null}
      {attachments.map((attachment) => {
        const downloadable = attachment.status === "limpo";
        return (
          <button
            key={attachment.id}
            type="button"
            disabled={!downloadable}
            onClick={() =>
              void handleDownloadAttachment(messageId, attachment).then(setErroDeDownload)
            }
            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-sans text-xs ${
              downloadable ? "cursor-pointer hover:bg-black/5" : "cursor-not-allowed opacity-60"
            }`}
            title={downloadable ? "Baixar anexo" : ATTACHMENT_STATUS_LABEL[attachment.status]}
          >
            <span className="truncate">📎 {attachment.fileName}</span>
            <span className="flex-shrink-0 opacity-70">
              {formatFileSize(attachment.sizeBytes)} · {ATTACHMENT_STATUS_LABEL[attachment.status]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function messageBubbleClassName(senderSide: OpportunityMessageSenderSide): string {
  // Comercial é quem está olhando este app — mesmo padrão visual de
  // `CommunicationsQueueView.messageBubbleClassName` (outbound à direita, inbound à esquerda),
  // adaptado de `direction` para `senderSide`.
  return senderSide === "comercial"
    ? "self-end bg-accent text-accent-contrast"
    : "self-start bg-neutral-100 text-text";
}

function MessageBubble({ message }: { message: OpportunityMessageDto }) {
  return (
    <div
      data-testid="opportunity-message-bubble"
      className={`max-w-[70%] rounded-lg px-3 py-2 font-sans text-xs ${messageBubbleClassName(message.senderSide)}`}
    >
      <span className="mb-0.5 block font-sans text-xs font-semibold">
        {message.senderDisplayName}
      </span>
      {message.body ? <p className="whitespace-pre-wrap break-words">{message.body}</p> : null}
      <MessageAttachmentsList messageId={message.id} attachments={message.attachments} />
      <span className="mt-1 block font-sans type-aux">{formatTimestamp(message.createdAt)}</span>
    </div>
  );
}

function MessageList({
  messages,
  loading,
}: {
  messages: OpportunityMessageDto[];
  loading: boolean;
}) {
  if (loading) return <SkeletonStack widths={["40%", "60%", "30%"]} />;
  if (messages.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          title="Nenhuma mensagem ainda"
          description="Mensagens trocadas entre Comercial e Pré-vendas sobre esta oportunidade aparecem aqui."
        />
      </div>
    );
  }
  return (
    <>
      {messages.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}
    </>
  );
}

/** Composer de envio — texto opcional + anexo opcional, ao menos um dos dois (mesma regra do
 * backend: 400 quando nenhum vier). `fileInputKey` remonta o `<input type="file">` depois de um
 * envio bem-sucedido — jeito mais simples de limpar um input de arquivo não-controlado sem ler
 * `ref.current` durante o render. */
function MessageComposer({
  draft,
  hasFile,
  fileInputKey,
  sending,
  onDraftChange,
  onFileChange,
  onSend,
}: {
  draft: string;
  hasFile: boolean;
  fileInputKey: number;
  sending: boolean;
  onDraftChange: (value: string) => void;
  onFileChange: (file: File | null) => void;
  onSend: () => void;
}) {
  const canSend = !sending && (draft.trim().length > 0 || hasFile);
  return (
    <div className="flex flex-shrink-0 flex-col gap-2 border-t border-border p-3">
      <textarea
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        placeholder="Escreva uma mensagem para o CMPCP…"
        disabled={sending}
        className="min-h-[64px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-xs text-text focus:border-accent"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BotaoArquivo
          key={fileInputKey}

          disabled={sending}
          onChange={(event) => onFileChange(event.target.files?.[0] ?? null)}
        />
        <Button variant="primary" disabled={!canSend} onClick={onSend}>
          {sending ? "Enviando…" : "Enviar"}
        </Button>
      </div>
    </div>
  );
}

async function loadThread(
  opportunityId: string | undefined,
): Promise<OpportunityMessageThreadDto | null> {
  if (!opportunityId) return null;
  return getOpportunityMessages(opportunityId);
}

export function OpportunityMessagingPanel({
  opportunityId,
  somenteLeitura = false,
}: {
  opportunityId?: string;
  /** Sem integração com o CMPCP: a conversa continua visível e nada é enviado. */
  somenteLeitura?: boolean;
}) {
  const threadQuery = useAsyncData<OpportunityMessageThreadDto | null>(
    () => loadThread(opportunityId),
    [opportunityId],
  );
  useOpportunityMessagingLiveUpdates(opportunityId, threadQuery.refetch, threadQuery.refetch);

  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // CRM-AUD2: enviar mensagem ao Pré-vendas exige `business.write` — quem só lê vê a conversa.
  const podeEscrever = usePodeEscrever();

  if (!opportunityId) return null;

  async function handleSend() {
    if (!opportunityId) return;
    if (!draft.trim() && !file) return;
    setSending(true);
    setSendError(null);
    try {
      await sendOpportunityMessage(opportunityId, {
        body: draft.trim() || undefined,
        file: file ?? undefined,
      });
      setDraft("");
      setFile(null);
      setFileInputKey((current) => current + 1);
      threadQuery.refetch();
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : "Não foi possível enviar a mensagem.");
    } finally {
      setSending(false);
    }
  }

  const messages = threadQuery.data?.messages ?? [];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {threadQuery.error ? (
        <div className="p-4">
          <InlineError message={threadQuery.error.message} variant="banner" />
        </div>
      ) : null}
      {sendError ? (
        <div className="px-4">
          <InlineError message={sendError} variant="banner" />
        </div>
      ) : null}

      <div
        role="region"
        aria-label="Mensagens com o CMPCP"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
      >
        <MessageList messages={messages} loading={threadQuery.loading} />
      </div>

      {somenteLeitura ? (
        <p className="border-t border-border p-3 font-sans type-aux text-text-soft">
          Sem integração com o CMPCP: a conversa fica só para leitura.
        </p>
      ) : null}

      {podeEscrever && !somenteLeitura ? (
        <MessageComposer
          draft={draft}
          hasFile={file !== null}
          fileInputKey={fileInputKey}
          sending={sending}
          onDraftChange={setDraft}
          onFileChange={setFile}
          onSend={() => void handleSend()}
        />
      ) : null}
    </div>
  );
}
