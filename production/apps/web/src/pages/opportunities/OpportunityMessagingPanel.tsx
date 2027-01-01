import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AvisoDeEspera } from "../../shared/AvisoDeEspera.js";
import { nomeDaDemanda } from "../../shared/codigos.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { ApiError } from "../../api/client.js";
import {
  downloadOpportunityMessageAttachment,
  getOpportunityMessages,
  markOpportunityMessagesRead,
  retryOpportunityMessage,
  sendOpportunityMessage,
  type EnvioAoCmpcpDto,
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

/**
 * F5/R10 — a aba "Mensagens" da Oportunidade 360: mensagem técnica Comercial↔PreSales, casca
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

/** R10: pendente, entregue, falhou e lida são estados diferentes; gravar aqui não é entregar. */
function estadoDaMensagem(message: OpportunityMessageDto): string | null {
  switch (message.deliveryStatus) {
    case "pendente":
      return "Pendente: ainda não chegou ao CMPCP";
    case "entregue":
      return message.readAt
        ? `Lida no CMPCP em ${formatTimestamp(message.readAt)}`
        : "Entregue ao CMPCP";
    case "falhou":
      return "Falhou: não chegou ao CMPCP";
    case "nao_enviada":
      return "Não enviada ao CMPCP (registro antigo)";
    default:
      return null;
  }
}

function MessageBubble({
  message,
  onRetry,
}: {
  message: OpportunityMessageDto;
  onRetry?: (messageId: string) => void;
}) {
  const estado = estadoDaMensagem(message);
  return (
    <div
      data-testid="opportunity-message-bubble"
      className={`max-w-[88%] shrink-0 rounded-lg px-3 py-2 font-sans text-xs md:max-w-[70%] ${messageBubbleClassName(message.senderSide)}`}
    >
      <span className="mb-0.5 block font-sans text-xs font-semibold">
        {message.senderDisplayName}
        {message.demandSequence ? (
          <span className="font-normal"> · demanda #{message.demandSequence}</span>
        ) : null}
      </span>
      {message.body ? (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>
      ) : null}
      <MessageAttachmentsList messageId={message.id} attachments={message.attachments} />
      <span className="mt-1 block font-sans type-aux">
        {formatTimestamp(message.createdAt)}
        {estado ? ` · ${estado}` : ""}
      </span>
      {message.deliveryStatus === "pendente" && message.proximaTentativa ? (
        <AvisoDeEspera oQue="mensagem" botao="Tentar de novo" em={message.proximaTentativa.em} />
      ) : null}
      {message.deliveryStatus === "falhou" ? (
        <span className="mt-1 flex flex-wrap items-center gap-2">
          {message.deliveryError ? <span>{message.deliveryError}</span> : null}
          {onRetry ? (
            <Button variant="secondary" onClick={() => onRetry(message.id)}>
              Tentar de novo
            </Button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function MessageList({
  messages,
  loading,
  onRetry,
}: {
  messages: OpportunityMessageDto[];
  loading: boolean;
  onRetry?: (messageId: string) => void;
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
        <MessageBubble key={message.id} message={message} onRetry={onRetry} />
      ))}
    </>
  );
}

function rotuloDaDemanda(d: EnvioAoCmpcpDto["demandas"][number]): string {
  return `#${d.sequence} · ${d.titulo ?? nomeDaDemanda(d.demandRef) ?? d.demandRef}`;
}

/** A pessoa escolhe a demanda (nunca a mais recente sozinha) e escreve. */
function MessageComposer({
  envio,
  demandId,
  draft,
  sending,
  onDemandChange,
  onDraftChange,
  onSend,
}: {
  envio: EnvioAoCmpcpDto;
  demandId: string;
  draft: string;
  sending: boolean;
  onDemandChange: (value: string) => void;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}) {
  const canSend = !sending && demandId !== "" && draft.trim().length > 0;
  return (
    <div className="sticky bottom-0 z-10 flex flex-shrink-0 flex-col gap-2 border-t border-border bg-surface p-3 md:static">
      <label className="flex flex-col gap-1 font-sans type-aux text-text-soft">
        Demanda desta mensagem
        <select
          value={demandId}
          onChange={(event) => onDemandChange(event.target.value)}
          disabled={sending}
          className="min-h-11 w-full rounded-md border border-border-strong bg-surface px-2 text-xs text-text"
        >
          {envio.demandas.length > 1 ? <option value="">Escolha a demanda</option> : null}
          {envio.demandas.map((d) => (
            <option key={d.id} value={d.id}>
              {rotuloDaDemanda(d)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          aria-label="Mensagem para o CMPCP"
          placeholder="Escreva uma mensagem para o CMPCP…"
          rows={2}
          maxLength={4000}
          disabled={sending}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-3 py-2 font-sans text-xs text-text focus:border-accent"
        />
        <Button variant="primary" className="min-h-11" disabled={!canSend} onClick={onSend}>
          {sending ? "Enviando…" : "Enviar"}
        </Button>
      </div>
    </div>
  );
}

/** Por que não há campo de envio: sem ligação com o CMPCP, ou perfil que só lê. */
function AvisoSemEnvio({
  envio,
  somenteLeitura,
  podeEscrever,
}: {
  envio: EnvioAoCmpcpDto | undefined;
  somenteLeitura: boolean;
  podeEscrever: boolean;
}) {
  let texto: string | null = null;
  if (somenteLeitura || (envio && !envio.disponivel)) {
    texto = `${envio?.motivo ?? "Sem integração com o CMPCP."} A conversa fica só para leitura; para falar com a equipe, use Mensagens › Equipe.`;
  } else if (envio?.disponivel && !podeEscrever) {
    texto = "Seu perfil permite ler, não enviar.";
  }
  if (!texto) return null;
  return <p className="border-t border-border p-3 font-sans type-aux text-text-soft">{texto}</p>;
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
  const [escolhida, setEscolhida] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // O mesmo pedido repetido usa o mesmo identificador: a mensagem não sai em dobro.
  const pendente = useRef<{ chave: string; messageId: string } | null>(null);
  // CRM-AUD2: enviar mensagem ao Pré-vendas exige `business.write` — quem só lê vê a conversa.
  const podeEscrever = usePodeEscrever();

  const envio = threadQuery.data?.envio;
  const demandId = envio?.demandas.some((d) => d.id === escolhida)
    ? escolhida
    : envio?.demandas.length === 1
      ? envio.demandas[0]!.id
      : "";
  const naoLidas = (threadQuery.data?.messages ?? []).filter(
    (m) => m.senderSide === "presales" && !m.readAt,
  ).length;

  useEffect(() => {
    if (!opportunityId || !podeEscrever || naoLidas === 0) return;
    // Falhar ao marcar não atrapalha a leitura: a próxima abertura tenta de novo.
    markOpportunityMessagesRead(opportunityId).catch(() => undefined);
  }, [opportunityId, podeEscrever, naoLidas]);

  if (!opportunityId) return null;

  async function agir(acao: () => Promise<unknown>, depois?: () => void) {
    setSending(true);
    setSendError(null);
    try {
      await acao();
      depois?.();
    } catch (err) {
      setSendError(
        err instanceof ApiError && err.status < 500
          ? err.message
          : "Envio sem confirmação. Tente novamente para conferir.",
      );
    } finally {
      setSending(false);
      threadQuery.refetch();
    }
  }

  function handleSend() {
    const body = draft.trim();
    if (!opportunityId || !body || !demandId || sending) return;
    const chave = `${demandId}\n${body}`;
    if (pendente.current?.chave !== chave) {
      pendente.current = { chave, messageId: crypto.randomUUID() };
    }
    const { messageId } = pendente.current;
    void agir(
      () => sendOpportunityMessage(opportunityId, { body, demandId, messageId }),
      () => {
        pendente.current = null;
        setDraft("");
      },
    );
  }

  const podeEnviar = podeEscrever && !somenteLeitura && envio?.disponivel === true;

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
        <MessageList
          messages={messages}
          loading={threadQuery.loading}
          onRetry={
            podeEnviar
              ? (id) => void agir(() => retryOpportunityMessage(opportunityId, id))
              : undefined
          }
        />
      </div>

      <AvisoSemEnvio envio={envio} somenteLeitura={somenteLeitura} podeEscrever={podeEscrever} />

      {podeEnviar ? (
        <MessageComposer
          envio={envio}
          demandId={demandId}
          draft={draft}
          sending={sending}
          onDemandChange={setEscolhida}
          onDraftChange={setDraft}
          onSend={handleSend}
        />
      ) : null}
    </div>
  );
}
