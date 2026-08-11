import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, Input, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import { claimCommunication, listCommunicationMessages, sendCommunicationMessage, type CommunicationMessageDto } from "../../api/communications.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";
import { EmailBodyHtml, MessageAttachments, STATUS_LABEL, STATUS_VARIANT, formatTimestamp } from "./communications-shared.js";
import { RichTextEditor } from "./RichTextEditor.js";

function parseEmailList(raw: string): string[] {
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function htmlToPlainTextFallback(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function threadDisplaySubject(subject: string | null, contactName: string | null, contactEmail: string | null): string {
  return subject ?? contactName ?? contactEmail ?? "(sem assunto)";
}

/**
 * Fase 12 ampliada (11/08/2026) — tela de e-mail estilo Outlook real (lista+leitor+compose
 * com assunto/CC/BCC/rich text/busca), substituindo a bolha de chat reaproveitada de
 * `CommunicationsQueueView.tsx` (WhatsApp, `MessagesPage.tsx`, continua inalterada —
 * ver `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`, Fase 12 "escopo ampliado
 * 09/08/2026").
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
 */
export function EmailQueueView() {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const queue = useCommunicationsQueue({ search: debouncedSearch });
  // Fase 21 (doc 12 §3, Tema 8 Parte B) — deep link real do sino de notificações
  // ("comunicação inbound nova"): `?communicationId=` abre a thread certa direto, sem
  // depender do comportamento padrão de selecionar a 1ª da fila.
  const [selectedId, setSelectedId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("communicationId"));
  const [messages, setMessages] = useState<CommunicationMessageDto[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<"reply" | "note">("reply");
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

  const emails = (queue.data ?? []).filter((c) => c.channel === "email");
  const selected = emails.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    const first = emails[0];
    if (!queue.loading && selectedId === null && first) {
      setSelectedId(first.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `emails` é um array novo a cada render (filter); reagir a `queue.data`/`selectedId` evita loop
  }, [queue.loading, queue.data, selectedId]);

  useEffect(() => {
    setComposerOpen(false);
    setCcBccVisible(false);
    setCc("");
    setBcc("");
    setNoteBody("");
    setBodyHtml("");
    if (!selectedId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessagesLoading(true);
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

  function openComposer(mode: "reply" | "note") {
    if (!selected) return;
    setComposerMode(mode);
    setComposerOpen(true);
    if (mode === "reply") {
      setTo(selected.contactEmail ?? "");
      setSubject(`Re: ${threadDisplaySubject(selected.subject, selected.contactName, selected.contactEmail)}`);
    }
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

  async function handleSend() {
    if (!selected) return;
    setSending(true);
    try {
      if (composerMode === "note") {
        if (!noteBody.trim()) return;
        await sendCommunicationMessage(selected.id, { body: noteBody.trim(), kind: "note" });
      } else {
        const plainTextFallback = htmlToPlainTextFallback(bodyHtml);
        if (!plainTextFallback) return;
        await sendCommunicationMessage(selected.id, {
          body: plainTextFallback,
          bodyHtml,
          kind: "text",
          subject: subject.trim() || undefined,
          to: parseEmailList(to).length > 0 ? parseEmailList(to) : undefined,
          cc: ccBccVisible && parseEmailList(cc).length > 0 ? parseEmailList(cc) : undefined,
          bcc: ccBccVisible && parseEmailList(bcc).length > 0 ? parseEmailList(bcc) : undefined,
        });
      }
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

  const sendDisabled = sending || (composerMode === "note" ? !noteBody.trim() : !htmlToPlainTextFallback(bodyHtml));

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border bg-surface px-4 py-1.5">
        <h1 className="font-sans text-[13px] font-semibold text-text">E-Mail</h1>
        <Input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Buscar por assunto, contato ou conteúdo…"
          data-testid="email-search-input"
          className="w-72"
        />
      </div>

      {queue.loading ? (
        <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : emails.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            title={debouncedSearch ? "Nenhum e-mail encontrado" : "Nenhum e-mail ainda"}
            description={
              debouncedSearch
                ? "Nenhuma thread bate com essa busca."
                : "A fila fica vazia até a primeira mensagem real chegar por e-mail (IMAP/SMTP ou OAuth Google/Microsoft já religados)."
            }
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-80 flex-shrink-0 flex-col overflow-y-auto border-r border-border" data-testid="email-thread-list">
            {emails.map((communication) => (
              <button
                key={communication.id}
                type="button"
                data-testid="email-thread-item"
                onClick={() => setSelectedId(communication.id)}
                className={`flex flex-col gap-1 border-b border-border px-4 py-3 text-left hover:bg-neutral-50 ${
                  selectedId === communication.id ? "bg-mist" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-sans text-[13px] font-semibold text-text">
                    {threadDisplaySubject(communication.subject, communication.contactName, communication.contactEmail)}
                  </span>
                  <Badge variant={STATUS_VARIANT[communication.status]}>{STATUS_LABEL[communication.status]}</Badge>
                </div>
                <span className="truncate font-sans text-[12px] text-text-muted">
                  {communication.contactName ?? communication.contactEmail ?? "—"}
                </span>
                <span className="truncate font-sans text-[12px] text-text-muted">{communication.lastMessagePreview ?? "—"}</span>
                <span className="font-sans text-[11px] text-text-muted">{formatTimestamp(communication.lastMessageAt)}</span>
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col" data-testid="email-reader">
            {selected ? (
              <>
                <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex flex-col">
                    <span className="font-sans text-[14px] font-semibold text-text">
                      {threadDisplaySubject(selected.subject, selected.contactName, selected.contactEmail)}
                    </span>
                    <span className="font-sans text-[11px] text-text-muted">
                      {selected.contactName ? `${selected.contactName} · ` : ""}
                      {selected.contactEmail ?? "sem e-mail de contato"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={STATUS_VARIANT[selected.status]}>{STATUS_LABEL[selected.status]}</Badge>
                    {!selected.assigneeUserId ? (
                      <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={handleClaim}>
                        Assumir
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                  {messagesLoading ? (
                    <SkeletonStack widths={["40%", "60%", "30%"]} />
                  ) : messages.length === 0 ? (
                    <span className="font-sans text-[12px] text-text-muted">Nenhuma mensagem nesta thread ainda.</span>
                  ) : (
                    messages.map((message) => (
                      <div key={message.id} data-testid="email-message-card" className="rounded-md border border-border bg-surface p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="font-sans text-[12px] font-semibold text-text">
                            {message.direction === "inbound" ? (selected.contactName ?? selected.contactEmail ?? "Contato") : (message.authorName ?? "Você")}
                          </span>
                          <span className="flex-shrink-0 font-sans text-[11px] text-text-muted">
                            {formatTimestamp(message.sentAt)}
                            {message.deliveryStatus ? ` · ${message.deliveryStatus}` : ""}
                          </span>
                        </div>
                        {message.kind === "note" ? (
                          <div className="rounded bg-warning-bg px-2 py-1.5 font-sans text-[12px] text-text-soft">
                            <span className="font-semibold">Nota interna:</span> {message.body}
                          </div>
                        ) : message.bodyHtml ? (
                          <EmailBodyHtml messageId={message.id} html={message.bodyHtml} attachments={message.attachments} />
                        ) : (
                          <p className="whitespace-pre-wrap break-words font-sans text-[13px] text-text">{message.body}</p>
                        )}
                        {message.kind !== "note" ? <MessageAttachments messageId={message.id} attachments={message.attachments} /> : null}
                      </div>
                    ))
                  )}
                </div>

                {feedback ? <p className="px-4 font-sans text-[12px] text-text-soft">{feedback}</p> : null}

                {!composerOpen ? (
                  <div className="flex flex-shrink-0 gap-2 border-t border-border p-3 pb-[76px]">
                    <Button variant="primary" onClick={() => openComposer("reply")}>
                      Responder
                    </Button>
                    <Button variant="secondary" onClick={() => openComposer("note")}>
                      Nota interna
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-shrink-0 flex-col gap-2 border-t border-border p-3 pb-[76px]" data-testid="email-compose-panel">
                    {composerMode === "reply" ? (
                      <>
                        <div className="flex items-center gap-2">
                          <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">Para</span>
                          <Input value={to} onChange={(event) => setTo(event.target.value)} placeholder="destinatario@exemplo.com" className="flex-1" />
                          {!ccBccVisible ? (
                            <button type="button" onClick={() => setCcBccVisible(true)} className="font-sans text-[11px] text-accent">
                              Cc/Cco
                            </button>
                          ) : null}
                        </div>
                        {ccBccVisible ? (
                          <>
                            <div className="flex items-center gap-2">
                              <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">Cc</span>
                              <Input value={cc} onChange={(event) => setCc(event.target.value)} placeholder="cc@exemplo.com" className="flex-1" />
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">Cco</span>
                              <Input value={bcc} onChange={(event) => setBcc(event.target.value)} placeholder="cco@exemplo.com" className="flex-1" />
                            </div>
                          </>
                        ) : null}
                        <div className="flex items-center gap-2">
                          <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">Assunto</span>
                          <Input value={subject} onChange={(event) => setSubject(event.target.value)} className="flex-1" />
                        </div>
                        <RichTextEditor onChangeHtml={setBodyHtml} ariaLabel="Corpo do e-mail" />
                      </>
                    ) : (
                      <textarea
                        value={noteBody}
                        onChange={(event) => setNoteBody(event.target.value)}
                        placeholder="Escreva uma nota interna…"
                        className="min-h-[64px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
                      />
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" onClick={() => setComposerOpen(false)}>
                        Cancelar
                      </Button>
                      <Button variant="primary" disabled={sendDisabled} onClick={handleSend} data-testid="email-send-button">
                        {sending ? "Enviando…" : composerMode === "note" ? "Adicionar nota" : "Enviar"}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-[12px] text-text-muted">Selecione um e-mail.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
