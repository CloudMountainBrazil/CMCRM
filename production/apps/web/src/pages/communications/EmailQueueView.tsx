import { BotaoDeSituacao } from "./BotaoDeSituacao.js";
import { InlineError } from "../../shared/InlineError.js";
import { CorreioEmRevisao } from "../../shared/CorreioEmRevisao.js";
import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, Input, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  claimCommunication,
  updateCommunicationStatus,
  createCommunication,
  listCommunicationMessages,
  sendCommunicationMessage,
  type CommunicationDto,
  type CommunicationMessageDto,
  type CommunicationStatus,
  type SendMessagePayload,
} from "../../api/communications.js";
import { resolveEmailSignatureTemplate } from "../../shared/emailSignature.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";
import {
  EmailBodyHtml,
  MessageAttachments,
  STATUS_LABEL,
  STATUS_VARIANT,
  formatTimestamp,
} from "./communications-shared.js";
import { RichTextEditor } from "./RichTextEditor.js";
import { EmailMessageHeader } from "./EmailMessageHeader.js";
import { splitQuotedHtml, splitQuotedText } from "./email-quote.js";

type Folder = "inbox" | "sent" | "all";
type ComposerMode = "reply" | "forward" | "note" | "new";

const FOLDER_LABEL: Record<Folder, string> = {
  inbox: "Caixa de entrada",
  sent: "Enviados",
  all: "Todos",
};

function parseEmailList(raw: string): string[] {
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function htmlToPlainTextFallback(html: string): string {
  return (
    html
      // Classe negada delimitada por `>` é O(n) (sem sobreposição/ambiguidade de backtracking);
      // sonarjs marca por heurística estática genérica, não por análise real desta regex.
      // eslint-disable-next-line sonarjs/super-linear-regex
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Filtro client-side pela direção da mensagem mais recente — não é sincronização real de pastas IMAP. */
function filterByFolder(emails: CommunicationDto[], folder: Folder): CommunicationDto[] {
  if (folder === "inbox") return emails.filter((c) => c.lastMessageDirection !== "outbound");
  if (folder === "sent") return emails.filter((c) => c.lastMessageDirection === "outbound");
  return emails;
}

/**
 * doc 19 Fase 3, entregável 2: o fallback antigo mostrava o NOME ou o E-MAIL do contato no
 * lugar do assunto — a mesma tipografia, a mesma posição, nenhuma diferença visual. Seis das
 * doze threads de e-mail não têm assunto, e todas as seis apareciam como se tivessem um.
 * Assunto que não existe agora diz que não existe; quem é o contato já está na linha de
 * baixo, tanto na lista quanto no leitor.
 */
function threadDisplaySubject(subject: string | null): string {
  return subject?.trim() ? subject : "(sem assunto)";
}

function CollapsedMessageRow({
  message,
  contactName,
  contactEmail,
  onExpand,
}: {
  message: CommunicationMessageDto;
  contactName: string | null;
  contactEmail: string | null;
  onExpand: () => void;
}) {
  // doc 19 Fase 3: com cabeçalho por mensagem, quem mandou é o remetente REAL dela — o
  // contato da thread só entra quando a mensagem é antiga e não tem cabeçalho nenhum.
  const label =
    message.fromName ??
    message.fromAddress ??
    (message.direction === "inbound"
      ? (contactName ?? contactEmail ?? "Contato")
      : (message.authorName ?? "Você"));
  const snippet =
    message.kind === "note" ? `Nota interna: ${message.body ?? ""}` : (message.body ?? "");
  return (
    <button
      type="button"
      onClick={onExpand}
      data-testid="email-message-collapsed"
      className="flex items-center gap-2.5 rounded-md border border-border bg-neutral-50 px-3 py-2 text-left hover:bg-neutral-100"
    >
      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-mist type-badge text-accent">
        {label.slice(0, 2).toUpperCase()}
      </span>
      <span className="flex-shrink-0 font-sans text-xs font-semibold text-text-soft">{label}</span>
      <span className="flex-1 truncate font-sans type-aux text-text-muted">{snippet}</span>
      <span className="flex-shrink-0 font-sans type-aux text-text-muted">
        {formatTimestamp(message.sentAt)}
      </span>
    </button>
  );
}

/** Trilha de pastas (inbox/sent/all) + filtro de status. Filtro client-side pela direção da mensagem mais recente — não é sincronização real de pastas IMAP. */
function FolderRail({
  folder,
  statusFilter,
  folderCounts,
  onSelectFolder,
  onSelectStatus,
}: {
  folder: Folder;
  statusFilter: CommunicationStatus | null;
  folderCounts: Record<Folder, number>;
  onSelectFolder: (folder: Folder) => void;
  onSelectStatus: (status: CommunicationStatus) => void;
}) {
  return (
    <div
      className="hidden w-44 flex-shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-neutral-50 p-2.5 md:flex"
      data-testid="email-folder-rail"
    >
      {(["inbox", "sent", "all"] as Folder[]).map((f) => (
        <button
          key={f}
          type="button"
          data-testid={`email-folder-${f}`}
          onClick={() => onSelectFolder(f)}
          className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-sans text-xs ${
            folder === f
              ? "bg-mist font-semibold text-accent"
              : "text-text-soft hover:bg-neutral-100"
          }`}
        >
          {FOLDER_LABEL[f]}
          <span className="type-eyebrow text-text-muted">{folderCounts[f]}</span>
        </button>
      ))}
      <div className="mt-2.5 px-2.5 pb-1 type-eyebrow text-text-muted">Status</div>
      {(["aguardando_humano", "em_atendimento", "resolvida"] as CommunicationStatus[]).map(
        (status) => (
          <button
            key={status}
            type="button"
            data-testid={`email-status-filter-${status}`}
            onClick={() => onSelectStatus(status)}
            className={`flex items-center gap-2 rounded-md px-2.5 py-1 text-left font-sans text-xs ${
              statusFilter === status
                ? "bg-neutral-100 text-text"
                : "text-text-muted hover:bg-neutral-100"
            }`}
          >
            <span
              className="h-1.5 w-1.5 flex-shrink-0 rounded-full"
              style={{ backgroundColor: "currentColor" }}
            />
            {STATUS_LABEL[status]}
          </button>
        ),
      )}
    </div>
  );
}

/** Lista de threads da pasta/filtro atual (não vazia — o estado vazio é decidido pelo chamador). */
function ThreadList({
  emails,
  selectedId,
  onSelect,
}: {
  emails: CommunicationDto[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      className="flex w-full min-w-0 flex-shrink-0 flex-col overflow-y-auto border-r border-border md:w-72"
      data-testid="email-thread-list"
    >
      {emails.map((communication) => (
        <button
          key={communication.id}
          type="button"
          data-testid="email-thread-item"
          onClick={() => onSelect(communication.id)}
          className={`flex flex-col gap-1 border-b border-border px-4 py-3 text-left hover:bg-neutral-50 ${
            selectedId === communication.id ? "bg-mist" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate type-card-title text-text">
              {threadDisplaySubject(communication.subject)}
            </span>
            <Badge variant={STATUS_VARIANT[communication.status]}>
              {STATUS_LABEL[communication.status]}
            </Badge>
          </div>
          <span className="flex items-center gap-1.5 font-sans type-aux text-text-muted">
            <span className="min-w-0 truncate">
              {communication.contactName ?? communication.contactEmail ?? "—"}
            </span>
            {communication.messageCount > 1 ? (
              <span
                className="flex-shrink-0 rounded-full bg-mist px-1.5 font-sans text-xs font-semibold text-accent"
                data-testid="email-thread-message-count"
                title={`${communication.messageCount} mensagens nesta conversa`}
              >
                {communication.messageCount}
              </span>
            ) : null}
            {communication.hasAttachments ? (
              <span
                className="flex-shrink-0"
                data-testid="email-thread-attachment-mark"
                title="Esta conversa tem anexo"
                aria-label="Esta conversa tem anexo"
              >
                📎
              </span>
            ) : null}
          </span>
          <span className="truncate font-sans type-aux text-text-muted">
            {communication.lastMessagePreview ?? "—"}
          </span>
          <span className="font-sans type-aux text-text-muted">
            {formatTimestamp(communication.lastMessageAt)}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Histórico da thread — mensagens antigas colapsadas (exceto as expandidas manualmente) + a mais recente sempre aberta. */
function MessageHistory({
  messagesLoading,
  messages,
  olderMessages,
  latestMessage,
  expandedMessageIds,
  selected,
  onExpand,
}: {
  messagesLoading: boolean;
  messages: CommunicationMessageDto[];
  olderMessages: CommunicationMessageDto[];
  latestMessage: CommunicationMessageDto | undefined;
  expandedMessageIds: Set<string>;
  selected: { contactName: string | null; contactEmail: string | null; subject: string | null };
  onExpand: (messageId: string) => void;
}) {
  if (messagesLoading) return <SkeletonStack widths={["40%", "60%", "30%"]} />;
  if (messages.length === 0) {
    return (
      <span className="font-sans type-aux text-text-muted">
        Nenhuma mensagem nesta conversa ainda.
      </span>
    );
  }
  return (
    <>
      {olderMessages.map((message) =>
        expandedMessageIds.has(message.id) ? (
          <MessageCard key={message.id} message={message} selected={selected} />
        ) : (
          <CollapsedMessageRow
            key={message.id}
            message={message}
            contactName={selected.contactName}
            contactEmail={selected.contactEmail}
            onExpand={() => onExpand(message.id)}
          />
        ),
      )}
      {latestMessage ? <MessageCard message={latestMessage} selected={selected} /> : null}
    </>
  );
}

/** Painel de composição — responder/encaminhar (destinatário+cc/bcc+assunto+rich text) ou nota interna (textarea simples). */
function ComposerPanel({
  composerMode,
  composerSeq,
  initialBodyHtml,
  to,
  onToChange,
  ccBccVisible,
  onShowCcBcc,
  cc,
  onCcChange,
  bcc,
  onBccChange,
  subject,
  onSubjectChange,
  onBodyHtmlChange,
  noteBody,
  onNoteBodyChange,
  sending,
  sendDisabled,
  onClose,
  onSend,
}: {
  composerMode: ComposerMode;
  composerSeq: number;
  initialBodyHtml: string;
  to: string;
  onToChange: (value: string) => void;
  ccBccVisible: boolean;
  onShowCcBcc: () => void;
  cc: string;
  onCcChange: (value: string) => void;
  bcc: string;
  onBccChange: (value: string) => void;
  subject: string;
  onSubjectChange: (value: string) => void;
  onBodyHtmlChange: (html: string) => void;
  noteBody: string;
  onNoteBodyChange: (value: string) => void;
  sending: boolean;
  sendDisabled: boolean;
  onClose: () => void;
  onSend: () => void;
}) {
  return (
    <div
      className="absolute inset-y-0 right-0 z-10 flex w-[600px] max-w-[92%] flex-col border-l border-border bg-surface shadow-[-4px_0_24px_rgba(22,50,79,0.12)]"
      data-testid="email-compose-panel"
    >
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
        <h3 className="type-card-title text-text">
          {composerMode === "note"
            ? "Nota interna"
            : composerMode === "forward"
              ? "Encaminhar"
              : composerMode === "new"
                ? "Novo e-mail"
                : "Responder"}
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-text-muted hover:bg-neutral-100"
          aria-label="Fechar"
          data-testid="email-compose-close"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div
        role="region"
        aria-label="Histórico da conversa"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
      >
        {composerMode !== "note" ? (
          <>
            <div className="flex items-center gap-2 border-b border-border pb-2">
              <span className="w-10 flex-shrink-0 font-sans type-aux text-text-muted">Para</span>
              <Input
                value={to}
                onChange={(event) => onToChange(event.target.value)}
                placeholder="destinatario@exemplo.com"
                className="flex-1"
              />
              {!ccBccVisible ? (
                <button
                  type="button"
                  onClick={onShowCcBcc}
                  className="flex-shrink-0 font-sans text-xs text-accent"
                >
                  Cc/Cco
                </button>
              ) : null}
            </div>
            {ccBccVisible ? (
              <>
                <div className="flex items-center gap-2 border-b border-border pb-2">
                  <span className="w-10 flex-shrink-0 font-sans type-aux text-text-muted">Cc</span>
                  <Input
                    value={cc}
                    onChange={(event) => onCcChange(event.target.value)}
                    placeholder="cc@exemplo.com"
                    className="flex-1"
                  />
                </div>
                <div className="flex items-center gap-2 border-b border-border pb-2">
                  <span className="w-10 flex-shrink-0 font-sans type-aux text-text-muted">Cco</span>
                  <Input
                    value={bcc}
                    onChange={(event) => onBccChange(event.target.value)}
                    placeholder="cco@exemplo.com"
                    className="flex-1"
                  />
                </div>
              </>
            ) : null}
            <div className="flex items-center gap-2 border-b border-border pb-2">
              <span className="w-10 flex-shrink-0 font-sans type-aux text-text-muted">Assunto</span>
              <Input
                value={subject}
                onChange={(event) => onSubjectChange(event.target.value)}
                placeholder="Assunto desta conversa"
                className="flex-1"
              />
            </div>
            <RichTextEditor
              key={composerSeq}
              initialHtml={initialBodyHtml}
              onChangeHtml={onBodyHtmlChange}
              ariaLabel="Corpo do e-mail"
            />
          </>
        ) : (
          <textarea
            value={noteBody}
            onChange={(event) => onNoteBodyChange(event.target.value)}
            placeholder="Escreva uma nota interna…"
            className="min-h-[140px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-xs text-text outline-none focus:border-accent"
          />
        )}
      </div>

      <div className="flex flex-shrink-0 justify-end gap-2 border-t border-border p-3">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          variant="primary"
          disabled={sendDisabled}
          onClick={onSend}
          data-testid="email-send-button"
        >
          {sending ? "Enviando…" : composerMode === "note" ? "Adicionar nota" : "Enviar"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Sem thread selecionada — só o aviso, exceto CMCRM-030 (QA F4, 10/11/2026): "+ Novo
 * e-mail" abre o compositor mesmo assim, único modo que não exige `selected`. Extraído de
 * `ReaderPane` para não empurrar a complexidade cognitiva dela além do limite do lint.
 */
function EmptyReaderPane({
  composerOpen,
  composerProps,
}: {
  composerOpen: boolean;
  composerProps: Parameters<typeof ComposerPanel>[0];
}) {
  const showNewEmailComposer = composerOpen && composerProps.composerMode === "new";
  return (
    <div className="relative flex min-w-0 flex-1 flex-col" data-testid="email-reader">
      <div className="flex flex-1 items-center justify-center type-aux text-text-muted">
        Selecione um e-mail.
      </div>
      {showNewEmailComposer ? <ComposerPanel {...composerProps} /> : null}
    </div>
  );
}

/** Coluna do leitor — cabeçalho da thread, histórico, ações rápidas e o composer sobreposto. */
function ReaderPane({
  selected,
  messagesLoading,
  messages,
  olderMessages,
  latestMessage,
  expandedMessageIds,
  onExpand,
  feedback,
  composerOpen,
  onOpenComposer,
  onClaim,
  onStatus,
  onVoltarParaLista,
  composerProps,
  podeEscrever,
}: {
  selected: CommunicationDto | null;
  messagesLoading: boolean;
  messages: CommunicationMessageDto[];
  olderMessages: CommunicationMessageDto[];
  latestMessage: CommunicationMessageDto | undefined;
  expandedMessageIds: Set<string>;
  onExpand: (messageId: string) => void;
  feedback: string | null;
  composerOpen: boolean;
  onOpenComposer: (mode: ComposerMode) => void;
  onClaim: () => void;
  onStatus: () => void;
  onVoltarParaLista: () => void;
  composerProps: Parameters<typeof ComposerPanel>[0];
  /**
   * CMCRM-020 (QA F2, U-CRMA-18/20): Assumir/Responder/Encaminhar/Nota interna chamam
   * `PATCH /:id/claim` e `POST /:id/messages`, as duas rotas que `BusinessWriteGuard` já
   * recusa sem `business.write` — até aqui os botões ficavam ativos para Visualizador, que só
   * descobria a recusa depois do clique. D-VISUALIZADOR (dono, 08/11/2026): a caixa
   * compartilhada continua de LEITURA para quem só lê (ver histórico da thread inteiro); só a
   * ação de escrever desaparece/desabilita.
   */
  podeEscrever: boolean;
}) {
  if (!selected) {
    return <EmptyReaderPane composerOpen={composerOpen} composerProps={composerProps} />;
  }
  return (
    <div className="relative flex min-w-0 flex-1 flex-col" data-testid="email-reader">
      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border px-4 py-2.5">
        <button
          type="button"
          onClick={onVoltarParaLista}
          className="-ml-1 flex-shrink-0 rounded px-1.5 py-1 font-sans text-xs text-accent hover:bg-neutral-100 lg:hidden"
          data-testid="email-voltar-para-lista"
        >
          ‹ Caixa
        </button>
        <div className="order-last flex min-w-0 flex-1 basis-full flex-col lg:order-none lg:basis-0">
          <span className="min-w-0 truncate type-card-title text-text">
            {threadDisplaySubject(selected.subject)}
          </span>
          <span className="truncate font-sans type-aux text-text-muted">
            {selected.contactName ? `${selected.contactName} · ` : ""}
            {selected.contactEmail ?? "sem e-mail de contato"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={STATUS_VARIANT[selected.status]}>{STATUS_LABEL[selected.status]}</Badge>
          {!selected.assigneeUserId ? (
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              disabled={!podeEscrever}
              title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
              onClick={onClaim}
            >
              Assumir
            </Button>
          ) : null}
          <BotaoDeSituacao
            status={selected.status}
            podeEscrever={podeEscrever}
            onClick={onStatus}
          />
        </div>
      </div>

      <div
        role="region"
        aria-label="Histórico da conversa"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
      >
        <MessageHistory
          messagesLoading={messagesLoading}
          messages={messages}
          olderMessages={olderMessages}
          latestMessage={latestMessage}
          expandedMessageIds={expandedMessageIds}
          selected={selected}
          onExpand={onExpand}
        />
      </div>

      {feedback ? <p className="px-4 font-sans type-aux text-text-soft">{feedback}</p> : null}

      {!composerOpen ? (
        <div className="flex flex-shrink-0 flex-wrap gap-2 border-t border-border p-3">
          <Button
            variant="primary"
            disabled={!podeEscrever}
            title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
            onClick={() => onOpenComposer("reply")}
          >
            Responder
          </Button>
          <Button
            variant="secondary"
            disabled={!podeEscrever}
            title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
            onClick={() => onOpenComposer("forward")}
            data-testid="email-forward-button"
          >
            Encaminhar
          </Button>
          <Button
            variant="secondary"
            disabled={!podeEscrever}
            title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
            onClick={() => onOpenComposer("note")}
          >
            Nota interna
          </Button>
        </div>
      ) : null}

      {composerOpen ? <ComposerPanel {...composerProps} /> : null}
    </div>
  );
}

/** Corpo da tela abaixo do cabeçalho: skeleton de carga, ou trilha de pastas + lista + leitor. */
function EmailWorkspace(props: {
  loading: boolean;
  /** Fase 8 do doc 19: a fila que falhou ao carregar diz isso, em vez de girar. */
  erroDeCarregamento: string | null;
  folder: Folder;
  statusFilter: CommunicationStatus | null;
  folderCounts: Record<Folder, number>;
  onSelectFolder: (folder: Folder) => void;
  onSelectStatus: (status: CommunicationStatus) => void;
  emails: CommunicationDto[];
  debouncedSearch: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** doc 19 Fase 3: em tela estreita, a lista e o leitor não cabem lado a lado — este estado diz qual dos dois está na frente. Acima de `lg` os dois aparecem sempre, e ele não tem efeito. */
  leitorNaFrente: boolean;
  readerProps: Parameters<typeof ReaderPane>[0];
}) {
  if (props.erroDeCarregamento) {
    return (
      <div className="p-6">
        <InlineError message={props.erroDeCarregamento} variant="banner" />
      </div>
    );
  }
  if (props.loading) {
    return (
      <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3 pb-0">
        <CorreioEmRevisao />
      </div>
      <div className="flex min-h-0 flex-1">
        <FolderRail
          folder={props.folder}
          statusFilter={props.statusFilter}
          folderCounts={props.folderCounts}
          onSelectFolder={props.onSelectFolder}
          onSelectStatus={props.onSelectStatus}
        />
        {props.emails.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              title={
                props.debouncedSearch ? "Nenhum e-mail encontrado" : "Nenhum e-mail nesta pasta"
              }
              description={
                props.debouncedSearch
                  ? "Nenhuma conversa bate com essa busca."
                  : "A integração de e-mail está em revisão e nenhuma mensagem nova está sendo recebida."
              }
            />
          </div>
        ) : (
          <>
            <div
              className={`min-h-0 min-w-0 flex-1 lg:flex lg:flex-none ${
                props.leitorNaFrente ? "hidden lg:flex" : "flex"
              }`}
            >
              <ThreadList
                emails={props.emails}
                selectedId={props.selectedId}
                onSelect={props.onSelect}
              />
            </div>
            <div
              className={`min-h-0 min-w-0 flex-1 ${props.leitorNaFrente ? "flex" : "hidden lg:flex"}`}
            >
              <ReaderPane {...props.readerProps} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Fase 12 ampliada (11/08/2026) — tela de e-mail estilo Outlook real (lista+leitor+compose
 * com assunto/CC/BCC/rich text/busca), substituindo a bolha de chat reaproveitada de
 * `CommunicationsQueueView.tsx` (WhatsApp, `MessagesPage.tsx`, continua inalterada —
 * ver `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`, Fase 12 "escopo ampliado
 * 09/08/2026").
 *
 * Enriquecimento aprovado via wireframe de alta fidelidade
 * (`https://claude.ai/code/artifact/c413b355-...`, 11/08/2026): pastas (opção LEVE —
 * filtro client-side pela direção da mensagem mais recente, NÃO é sincronização real de
 * pastas IMAP — isso ficou fora de escopo, decisão explícita), histórico de thread
 * colapsado (só a mensagem mais recente expandida), botão Encaminhar, compose num painel
 * maior, e assinatura de e-mail padrão inserida automaticamente (modelo configurado pelo
 * admin em Administração > Organização, `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/
 * `{{empresa}}` resolvidos com os dados do usuário atual — nunca uma versão salva por
 * pessoa, sempre gerada na hora).
 *
 * Gap real e deliberado, herdado do backend (documentado lá, `communications.service.ts`):
 * anexo no ENVIO não existe ainda (upload/storage/scan antes de enviar é trabalho relevante
 * por si só) — o compose não mostra opção de anexar arquivo. Leitura de anexo (mensagens já
 * recebidas) continua funcionando normalmente via `MessageAttachments`.
 *
 * Outro gap real: o backend não persiste a lista de destinatários (to/cc) POR MENSAGEM —
 * só o `subject` fica na thread (migration 0029). Por isso o leitor mostra o contato da
 * thread como remetente/destinatário, não um cabeçalho completo "Para: / Cc:" por mensagem
 * individual (dado que não existe ainda) — nunca fabricado.
 *
 * CMCRM-030 (QA F4, 10/11/2026): "Novo e-mail" (botão no cabeçalho, iniciar thread com um
 * contato NOVO do zero) chama `POST /communications` (U-CRMA-26, real desde a F2) —
 * reaproveita o mesmo `ComposerPanel` dos outros modos (`composerMode: "new"`), só sem
 * `selected` (a `ReaderPane` abre o compositor mesmo sem thread escolhida nesse modo). O
 * mesmo limite de envio (`RateLimitBucketStore`) e a mesma conexão pessoal de quem está
 * enviando do `POST /:id/messages` já existente valem aqui, porque é o mesmo serviço.
 *
 * Fase 2 (doc 18 §2 item 2): componente decomposto (cc88 → orquestrador + 5 subcomponentes
 * acima: `FolderRail`, `ThreadList`, `MessageHistory`, `ComposerPanel`, mais os já
 * existentes `CollapsedMessageRow`/`MessageCard`). Mesma renderização, mesmos callbacks,
 * comportamento provado igual por `EmailQueueView.test.tsx` (baseline escrito e verde ANTES
 * da decomposição, sem alterar nenhuma asserção depois).
 */
export function EmailQueueView() {
  const { user: shellUser, organization: shellOrganization } = useShellData();
  const podeEscrever = temCapacidade(shellUser, "business.write");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const queue = useCommunicationsQueue({ search: debouncedSearch });
  // Fase 21 (doc 12 §3, Tema 8 Parte B) — deep link real do sino de notificações
  // ("comunicação inbound nova"): `?communicationId=` abre a thread certa direto, sem
  // depender do comportamento padrão de selecionar a 1ª da fila.
  // doc 19 Fase 3: abaixo de `lg` a tela mostra uma coisa de cada vez — abrir um e-mail
  // traz o leitor para a frente, "‹ Caixa" devolve a lista. Antes desta fase, a trilha de
  // pastas (176px) mais a lista (288px) não deixavam largura nenhuma para o leitor: em
  // 360px ele ficava inteiramente fora da tela e não havia como ler e-mail nenhum.
  const [leitorNaFrente, setLeitorNaFrente] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("communicationId"),
  );
  // CMCRM-030 (QA F4, 10/11/2026): a thread criada por "+ Novo e-mail" só existe no
  // `queue.data` depois do `refetch()` resolver — selecionar `created.id` ANTES disso
  // dispara a correção de seleção obsoleta (abaixo) de volta pro primeiro e-mail da lista,
  // já que a thread nova ainda não está em `emails`. Guarda o id até ele aparecer de verdade.
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  const [folder, setFolder] = useState<Folder>("inbox");
  const [statusFilter, setStatusFilter] = useState<CommunicationStatus | null>(null);
  const [messages, setMessages] = useState<CommunicationMessageDto[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [expandedMessageIds, setExpandedMessageIds] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<ComposerMode>("reply");
  const [composerSeq, setComposerSeq] = useState(0);
  const [initialBodyHtml, setInitialBodyHtml] = useState("");
  const [to, setTo] = useState("");
  const [ccBccVisible, setCcBccVisible] = useState(false);
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [noteBody, setNoteBody] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const allEmails = (queue.data ?? []).filter((c) => c.channel === "email");
  const folderCounts: Record<Folder, number> = {
    inbox: allEmails.filter((c) => c.lastMessageDirection !== "outbound").length,
    sent: allEmails.filter((c) => c.lastMessageDirection === "outbound").length,
    all: allEmails.length,
  };
  const byFolder = filterByFolder(allEmails, folder);
  const emails = statusFilter ? byFolder.filter((c) => c.status === statusFilter) : byFolder;
  const selected = allEmails.find((c) => c.id === selectedId) ?? null;

  // CMCRM-030 (QA F4, 10/11/2026): só troca a seleção para a thread recém-criada quando ela
  // de fato chega em `queue.data` — antes disso a seleção atual continua válida, então o
  // bloco de "seleção obsoleta" abaixo não a substitui pela primeira da lista.
  if (pendingSelectId && allEmails.some((email) => email.id === pendingSelectId)) {
    setSelectedId(pendingSelectId);
    setPendingSelectId(null);
    setLeitorNaFrente(true);
  }

  // Fase 2 (doc 18 §2 item 3): ajuste de estado DURANTE o render — mesma técnica do bloco
  // abaixo. Substitui o `useEffect` original que chamava `setSelectedId` sincronamente no
  // topo do efeito sempre que a seleção ficava inválida (pasta/status mudou, ou a thread
  // selecionada sumiu da fila). Determinístico: converge em uma renderização extra, sem
  // laço (a condição fica falsa assim que `selectedId` aponta para uma thread existente).
  const firstEmail = emails[0];
  const selectionIsStale = selectedId === null || !emails.some((e) => e.id === selectedId);
  if (!queue.loading && selectionIsStale && firstEmail) {
    setSelectedId(firstEmail.id);
  }

  // Fase 2 (doc 18 §2 item 3): ajuste de estado DURANTE o render (não dentro de um efeito)
  // quando `selectedId` muda — mesmo padrão documentado do React para "resetar estado
  // quando uma prop muda". Substitui o bloco de `setComposerOpen(false)`/.../`setMessages([])`
  // que rodava sincronamente no topo do `useEffect` original
  // (`react-hooks/set-state-in-effect`), sem mudar nenhum valor resultante.
  const [prevSelectedId, setPrevSelectedId] = useState(selectedId);
  if (selectedId !== prevSelectedId) {
    setPrevSelectedId(selectedId);
    setComposerOpen(false);
    setCcBccVisible(false);
    setCc("");
    setBcc("");
    setNoteBody("");
    setBodyHtml("");
    setExpandedMessageIds(new Set());
    setMessages([]);
    if (selectedId) setMessagesLoading(true);
  }

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    listCommunicationMessages(selectedId).then((result) => {
      if (!cancelled) {
        setMessages(result);
        setMessagesLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  function computeSignatureHtml(): string {
    const template = shellOrganization?.emailSignatureTemplate;
    if (!template || !shellUser) return "";
    const resolved = resolveEmailSignatureTemplate(template, {
      nome: shellUser.name,
      cargo: shellUser.jobTitle ?? "",
      telefone: shellUser.phone ?? "",
      email: shellUser.email,
      empresa: shellOrganization?.name ?? "",
    });
    return `<p><br></p><div style="margin-top:6px;padding-top:8px;border-top:1px solid #d7d9cf;color:#63717E;font-size:12px;line-height:1.5">${resolved}</div>`;
  }

  function openComposer(mode: ComposerMode) {
    // CMCRM-030 (QA F4, 10/11/2026): "new" é o único modo sem thread selecionada — os
    // demais (responder/encaminhar/nota) continuam exigindo `selected`.
    if (mode !== "new" && !selected) return;
    setComposerMode(mode);
    setComposerOpen(true);
    setComposerSeq((n) => n + 1);
    setCcBccVisible(false);
    setCc("");
    setBcc("");
    // doc 19 Fase 3: thread sem assunto abre o campo VAZIO em vez de prefixar "Re:" a um
    // assunto que não existe. Seis das doze threads de e-mail estão nessa situação, e
    // responder é justamente o momento em que alguém pode dar um assunto a elas — o serviço
    // grava o que for escrito aqui na thread que ainda não tem nenhum.
    const assuntoDaThread = selected?.subject?.trim() ?? "";
    if (mode === "reply") {
      setTo(selected?.contactEmail ?? "");
      setSubject(assuntoDaThread ? `Re: ${assuntoDaThread}` : "");
    } else if (mode === "forward") {
      setTo("");
      setSubject(assuntoDaThread ? `Fwd: ${assuntoDaThread}` : "");
    } else if (mode === "new") {
      setTo("");
      setSubject("");
    }
    setInitialBodyHtml(mode === "note" ? "" : computeSignatureHtml());
    setBodyHtml(mode === "note" ? "" : computeSignatureHtml());
  }

  async function handleClaim() {
    if (!selected) return;
    try {
      await claimCommunication(selected.id);
      setFeedback("Conversa assumida.");
      queue.refetch();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : "Não foi possível assumir a conversa.");
    }
  }

  async function handleStatus() {
    if (!selected) return;
    const reabrir = selected.status === "resolvida";
    try {
      await updateCommunicationStatus(selected.id, reabrir ? "em_atendimento" : "resolvida");
      setFeedback(reabrir ? "Conversa reaberta." : "Conversa resolvida.");
      queue.refetch();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : "Não foi possível mudar a situação.");
    }
  }

  function buildSendPayload(): SendMessagePayload | null {
    if (composerMode === "note") {
      return noteBody.trim() ? { body: noteBody.trim(), kind: "note" } : null;
    }
    const plainTextFallback = htmlToPlainTextFallback(bodyHtml);
    if (!plainTextFallback) return null;
    return {
      body: plainTextFallback,
      bodyHtml,
      kind: "text",
      subject: subject.trim() || undefined,
      to: parseEmailList(to).length > 0 ? parseEmailList(to) : undefined,
      cc: ccBccVisible && parseEmailList(cc).length > 0 ? parseEmailList(cc) : undefined,
      bcc: ccBccVisible && parseEmailList(bcc).length > 0 ? parseEmailList(bcc) : undefined,
    };
  }

  /**
   * CMCRM-030 (QA F4, 10/11/2026): `POST /communications` (U-CRMA-26) exige `to`/`subject`/
   * `body` não vazios — diferente de `SendMessagePayload`, onde tudo além do corpo é
   * opcional (a thread já existe e já tem contato/assunto).
   */
  function buildCreatePayload(): {
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    body: string;
    bodyHtml: string;
  } | null {
    const toList = parseEmailList(to);
    const plainTextFallback = htmlToPlainTextFallback(bodyHtml);
    if (toList.length === 0 || !subject.trim() || !plainTextFallback) return null;
    return {
      to: toList,
      cc: ccBccVisible && parseEmailList(cc).length > 0 ? parseEmailList(cc) : undefined,
      bcc: ccBccVisible && parseEmailList(bcc).length > 0 ? parseEmailList(bcc) : undefined,
      subject: subject.trim(),
      body: plainTextFallback,
      bodyHtml,
    };
  }

  async function handleSend() {
    if (composerMode === "new") {
      const createPayload = buildCreatePayload();
      if (!createPayload) return;
      setSending(true);
      try {
        const created = await createCommunication(createPayload);
        setFeedback("E-mail enviado.");
        setComposerOpen(false);
        setBodyHtml("");
        // A thread nova tem a primeira mensagem OUTBOUND — na pasta "Caixa de entrada"
        // (filtro padrão) ela nunca aparece, e a seleção acabaria revertida para a 1ª
        // thread visível (ver `pendingSelectId` acima). "Todos" sempre a inclui.
        setFolder("all");
        setStatusFilter(null);
        setPendingSelectId(created.id);
        queue.refetch();
      } catch (err) {
        setFeedback(err instanceof ApiError ? err.message : "Não foi possível enviar o e-mail.");
      } finally {
        setSending(false);
      }
      return;
    }
    if (!selected) return;
    const payload = buildSendPayload();
    if (!payload) return;
    setSending(true);
    try {
      await sendCommunicationMessage(selected.id, payload);
      const refreshed = await listCommunicationMessages(selected.id);
      setMessages(refreshed);
      setFeedback(composerMode === "note" ? "Nota interna adicionada." : "E-mail enviado.");
      setComposerOpen(false);
      setBodyHtml("");
      setNoteBody("");
      queue.refetch();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : "Não foi possível enviar o e-mail.");
    } finally {
      setSending(false);
    }
  }

  const composerHasContent =
    composerMode === "note"
      ? Boolean(noteBody.trim())
      : composerMode === "new"
        ? Boolean(buildCreatePayload())
        : Boolean(htmlToPlainTextFallback(bodyHtml));
  const sendDisabled = sending || !composerHasContent;
  const olderMessages = messages.slice(0, -1);
  const latestMessage = messages[messages.length - 1];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-4 py-1.5">
        <Input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Buscar por assunto, contato ou conteúdo…"
          data-testid="email-search-input"
          className="w-full min-w-0 sm:w-72"
        />
        <span className="flex-1" />
        <Button
          variant="primary"
          disabled={!podeEscrever}
          title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
          onClick={() => openComposer("new")}
          data-testid="email-new-button"
        >
          + Novo e-mail
        </Button>
      </div>

      <EmailWorkspace
        loading={queue.loading}
        erroDeCarregamento={queue.erroDeCarregamento}
        folder={folder}
        statusFilter={statusFilter}
        folderCounts={folderCounts}
        onSelectFolder={setFolder}
        onSelectStatus={(status) =>
          setStatusFilter((current) => (current === status ? null : status))
        }
        emails={emails}
        debouncedSearch={debouncedSearch}
        selectedId={selectedId}
        leitorNaFrente={leitorNaFrente}
        onSelect={(id) => {
          setSelectedId(id);
          setLeitorNaFrente(true);
        }}
        readerProps={{
          selected,
          messagesLoading,
          messages,
          olderMessages,
          latestMessage,
          expandedMessageIds,
          onExpand: (messageId) => setExpandedMessageIds((prev) => new Set(prev).add(messageId)),
          feedback,
          composerOpen,
          onOpenComposer: openComposer,
          onClaim: () => void handleClaim(),
          onStatus: () => void handleStatus(),
          onVoltarParaLista: () => setLeitorNaFrente(false),
          podeEscrever,
          composerProps: {
            composerMode,
            composerSeq,
            initialBodyHtml,
            to,
            onToChange: setTo,
            ccBccVisible,
            onShowCcBcc: () => setCcBccVisible(true),
            cc,
            onCcChange: setCc,
            bcc,
            onBccChange: setBcc,
            subject,
            onSubjectChange: setSubject,
            onBodyHtmlChange: setBodyHtml,
            noteBody,
            onNoteBodyChange: setNoteBody,
            sending,
            sendDisabled,
            onClose: () => setComposerOpen(false),
            onSend: () => void handleSend(),
          },
        }}
      />
    </div>
  );
}

/** O "…" que todo cliente de e-mail tem: abre e fecha o histórico citado da mensagem. */
function QuotedToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid="email-quote-toggle"
      aria-expanded={open}
      aria-label={open ? "Ocultar histórico citado" : "Mostrar histórico citado"}
      className="mt-2 self-start rounded border border-border bg-neutral-50 px-2 py-0.5 font-sans text-xs leading-tight text-text-muted hover:bg-neutral-100"
    >
      •••
    </button>
  );
}

/**
 * doc 19 Fase 3, entregável 3: o corpo com a citação recolhida. Numa quinta resposta, a
 * mensagem que a pessoa escreveu tem duas linhas e o que aparecia eram quatro cópias da
 * conversa inteira coladas embaixo dela.
 */
function MessageBody({ message }: { message: CommunicationMessageDto }) {
  const [quotedOpen, setQuotedOpen] = useState(false);
  const html = message.bodyHtml;
  const split = html ? splitQuotedHtml(html) : splitQuotedText(message.body ?? "");
  return (
    <div className="flex flex-col">
      {html ? (
        <EmailBodyHtml
          messageId={message.id}
          html={split.visible}
          attachments={message.attachments}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words font-sans text-xs text-text">
          {split.visible}
        </p>
      )}
      {split.quoted ? (
        <QuotedToggle open={quotedOpen} onToggle={() => setQuotedOpen((open) => !open)} />
      ) : null}
      {split.quoted && quotedOpen ? (
        <div className="mt-2 border-l-2 border-border pl-3" data-testid="email-quoted-body">
          {html ? (
            <EmailBodyHtml
              messageId={message.id}
              html={split.quoted}
              attachments={message.attachments}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words font-sans type-aux text-text-muted">
              {split.quoted}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function MessageCard({
  message,
  selected,
}: {
  message: CommunicationMessageDto;
  selected: { contactName: string | null; contactEmail: string | null; subject: string | null };
}) {
  // Nota interna não é e-mail: não tem remetente, destinatário nem cópia, e um cabeçalho de
  // e-mail nela seria mentira. Continua com a identificação simples de quem escreveu.
  if (message.kind === "note") {
    return (
      <div
        data-testid="email-message-card"
        className="rounded-md border border-border bg-surface p-3"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-sans text-xs font-semibold text-text">
            {message.authorName ?? "Você"}
          </span>
          <span className="flex-shrink-0 font-sans type-aux text-text-muted">
            {formatTimestamp(message.sentAt)}
          </span>
        </div>
        <div className="rounded bg-warning-bg px-2 py-1.5 font-sans type-aux text-text-soft">
          <span className="font-semibold">Nota interna:</span> {message.body}
        </div>
      </div>
    );
  }
  return (
    <div
      data-testid="email-message-card"
      className="rounded-md border border-border bg-surface p-3"
    >
      <EmailMessageHeader
        message={message}
        contactName={selected.contactName}
        contactEmail={selected.contactEmail}
        threadSubject={selected.subject}
      />
      <MessageBody message={message} />
      <MessageAttachments messageId={message.id} attachments={message.attachments} />
    </div>
  );
}
