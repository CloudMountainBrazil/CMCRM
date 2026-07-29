import { Button } from "design-system";
import type { Communication, ThreadMessage } from "mock-data";
import { formatRelativeLong } from "./format";

export interface ThreadViewProps {
  communication: Communication | null;
  messages: ThreadMessage[];
  personName?: string;
  companyName?: string;
  opportunityLinkLabel: string;
  onOpenAssociationOrOpportunity: () => void;
  onOpenContext: () => void;
  whatsappDisconnected: boolean;
  onReconnect: () => void;
  unassociated: boolean;
  claimedByMe: boolean;
  onClaim: () => void;
  draftText: string;
  onDraftChange: (value: string) => void;
  composerMode: "reply" | "note";
  onToggleNoteMode: () => void;
  onSuggestDraft: () => void;
  onAttach: () => void;
  pendingAttachments: Array<{ id: string; name: string; sizeLabel: string }>;
  sendFailedPending: boolean;
  onSend: () => void;
  onRetry: () => void;
  mobileOnBack?: () => void;
}

function AttachmentIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5 8.5l4-4a2.5 2.5 0 0 1 3.5 3.5l-6 6a1.5 1.5 0 0 1-2-2l5-5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MessageBubble({ message }: { message: ThreadMessage }) {
  const isOut = message.direction === "outbound";
  return (
    <div className={`flex ${isOut ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[62%] rounded-[10px] px-3 py-2.5 font-sans text-[12.5px] ${
          isOut
            ? "rounded-tr-[2px] bg-accent text-accent-contrast"
            : "rounded-tl-[2px] border border-border bg-surface text-text"
        }`}
      >
        <p>{message.body}</p>
        {message.attachments?.length ? (
          <div className="mt-2 flex flex-col gap-1">
            {message.attachments.map((attachment) => (
              <span key={attachment.id} className="flex items-center gap-1.5 text-[11px] opacity-90">
                <AttachmentIcon />
                {attachment.name} · {attachment.sizeLabel}
              </span>
            ))}
          </div>
        ) : null}
        <div className="mt-1 text-[10px] opacity-75">
          {message.authorLabel} · {formatRelativeLong(message.sentAt)}
          {message.deliveryStatus === "failed" ? " · não enviada" : null}
        </div>
      </div>
    </div>
  );
}

function AiNoteBlock({ message }: { message: ThreadMessage }) {
  const isHandoff = message.kind === "handoff";
  return (
    <div
      className={`flex max-w-[78%] flex-col gap-1 self-start rounded-ds px-3 py-2.5 font-sans text-xs ${
        isHandoff ? "bg-danger-bg text-danger" : "bg-mist text-text"
      }`}
    >
      <span className={`flex items-center gap-1.5 text-[10.5px] font-bold ${isHandoff ? "text-danger" : "text-accent"}`}>
        ◆ {isHandoff ? "Transferido para atendimento humano" : (message.aiLabel ?? "Resumo da IA")}
      </span>
      <span>{message.body}</span>
      {message.evidence ? <span className="text-[11px] text-text-muted">{message.evidence}</span> : null}
    </div>
  );
}

function InternalNoteBlock({ message }: { message: ThreadMessage }) {
  return (
    <div className="self-stretch rounded-ds border border-dashed border-warning bg-warning-bg px-3 py-2 font-sans text-[11.5px] text-warning">
      Nota interna · {message.authorLabel}: {message.body}
    </div>
  );
}

export function ThreadView({
  communication,
  messages,
  personName,
  companyName,
  opportunityLinkLabel,
  onOpenAssociationOrOpportunity,
  onOpenContext,
  whatsappDisconnected,
  onReconnect,
  unassociated,
  claimedByMe,
  onClaim,
  draftText,
  onDraftChange,
  composerMode,
  onToggleNoteMode,
  onSuggestDraft,
  onAttach,
  pendingAttachments,
  sendFailedPending,
  onSend,
  onRetry,
  mobileOnBack,
}: ThreadViewProps) {
  if (!communication) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 bg-page-bg px-6 py-10 text-center">
        <h4 className="font-sans text-[13px] font-semibold text-text">Selecione uma conversa</h4>
        <p className="max-w-[32ch] font-sans text-xs text-text-muted">
          Escolha uma conversa na lista ao lado para ver o histórico completo.
        </p>
      </div>
    );
  }

  const title = personName ? (companyName ? `${personName} · ${companyName}` : personName) : (companyName ?? communication.fromLabel);
  const subtitle = communication.subject;
  const isWhatsappDisconnected = whatsappDisconnected && communication.channel === "whatsapp";
  const pendingHandoff = Boolean(communication.handoff) && !claimedByMe;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-page-bg" data-testid="thread-view">
      <div className="flex flex-shrink-0 items-center gap-3 border-b border-border bg-surface px-4 py-2.5">
        {mobileOnBack ? (
          <button type="button" onClick={mobileOnBack} className="font-sans text-xs font-semibold text-accent lg:hidden">
            ← Voltar
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-sans text-[13px] font-semibold text-text">{title}</h2>
          {subtitle ? <p className="truncate font-sans text-[11.5px] text-text-soft">{subtitle}</p> : null}
        </div>
        {!unassociated ? (
          <button
            type="button"
            onClick={onOpenAssociationOrOpportunity}
            className="hidden flex-shrink-0 items-center gap-1.5 rounded-ds border border-border bg-surface px-2.5 py-1 font-sans text-[11.5px] text-text hover:bg-neutral-100 sm:flex"
          >
            {opportunityLinkLabel}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onOpenContext}
          title="Mostrar/ocultar contexto"
          aria-label="Mostrar/ocultar contexto"
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-ds text-text-soft hover:bg-neutral-100"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.5 2.5v11" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4">
        {isWhatsappDisconnected ? (
          <div className="flex items-center gap-2.5 rounded-ds bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span>A sincronização do WhatsApp foi interrompida porque a autorização expirou. Mensagens já recebidas continuam disponíveis.</span>
            <Button variant="secondary" className="ml-auto h-7 flex-shrink-0 px-2.5 text-[11px]" onClick={onReconnect}>
              Reconectar
            </Button>
          </div>
        ) : null}

        {messages.map((message) =>
          message.kind === "message" ? (
            <MessageBubble key={message.id} message={message} />
          ) : message.kind === "internal-note" ? (
            <InternalNoteBlock key={message.id} message={message} />
          ) : (
            <AiNoteBlock key={message.id} message={message} />
          ),
        )}

        {pendingHandoff ? (
          <div className="flex items-center gap-2.5 rounded-ds bg-mist px-3.5 py-2.5 font-sans text-xs text-text">
            <span>Esta conversa está aguardando um atendente humano assumir.</span>
            <Button variant="secondary" className="ml-auto h-7 flex-shrink-0 px-2.5 text-[11px]" onClick={onClaim}>
              Assumir conversa
            </Button>
          </div>
        ) : null}

        {sendFailedPending ? (
          <div className="flex items-center gap-2.5 rounded-ds bg-danger-bg px-3.5 py-2.5 font-sans text-xs text-danger">
            <span>Não foi possível enviar sua mensagem. Ela foi salva como rascunho — nada foi perdido.</span>
            <Button variant="secondary" className="ml-auto h-7 flex-shrink-0 px-2.5 text-[11px]" onClick={onRetry}>
              Tentar novamente
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-shrink-0 flex-col gap-2 border-t border-border bg-surface px-3.5 py-2.5">
        <textarea
          aria-label={composerMode === "note" ? "Escreva uma nota interna" : "Escreva uma resposta"}
          value={draftText}
          onChange={(event) => onDraftChange(event.target.value)}
          disabled={isWhatsappDisconnected}
          placeholder={
            isWhatsappDisconnected
              ? "Reconecte o WhatsApp para responder…"
              : composerMode === "note"
                ? "Escreva uma nota interna (não é enviada ao cliente)…"
                : unassociated
                  ? "Escreva uma resposta…"
                  : "Escreva uma resposta…"
          }
          rows={2}
          className="min-h-[44px] w-full resize-y rounded-ds border border-border bg-neutral-50 px-2.5 py-2 font-sans text-[12.5px] text-text disabled:opacity-60"
        />
        {pendingAttachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {pendingAttachments.map((attachment) => (
              <span
                key={attachment.id}
                className="flex items-center gap-1.5 rounded-full bg-neutral-100 px-2 py-1 font-sans text-[10.5px] text-text-soft"
              >
                <AttachmentIcon />
                {attachment.name}
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" className="h-7 px-2.5 text-[11px]" onClick={onAttach} disabled={isWhatsappDisconnected}>
            <AttachmentIcon />
            Anexo
          </Button>
          <Button
            variant={composerMode === "note" ? "primary" : "secondary"}
            className="h-7 px-2.5 text-[11px]"
            onClick={onToggleNoteMode}
          >
            Nota interna
          </Button>
          {composerMode === "reply" ? (
            <Button variant="ghost" className="h-7 px-2.5 text-[11px]" onClick={onSuggestDraft} disabled={isWhatsappDisconnected}>
              ◆ Sugerir rascunho
            </Button>
          ) : null}
          <span className="flex-1" />
          {unassociated && composerMode === "reply" ? (
            <Button variant="primary" className="h-7 px-3 text-[11px]" onClick={onOpenAssociationOrOpportunity}>
              Associar antes de responder
            </Button>
          ) : (
            <Button
              variant="primary"
              className="h-7 px-3 text-[11px]"
              onClick={onSend}
              disabled={isWhatsappDisconnected || draftText.trim().length === 0}
            >
              {composerMode === "note" ? "Salvar nota" : "Enviar"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
