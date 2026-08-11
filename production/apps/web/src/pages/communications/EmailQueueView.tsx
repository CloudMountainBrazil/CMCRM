import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, Input, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  claimCommunication,
  listCommunicationMessages,
  sendCommunicationMessage,
  type CommunicationMessageDto,
  type CommunicationStatus,
} from "../../api/communications.js";
import { resolveEmailSignatureTemplate } from "../../shared/emailSignature.js";
import { useShellData } from "../../shell/useSession.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";
import {
  EmailBodyHtml,
  MessageAttachments,
  STATUS_LABEL,
  STATUS_VARIANT,
  formatTimestamp,
} from "./communications-shared.js";
import { RichTextEditor } from "./RichTextEditor.js";

type Folder = "inbox" | "sent" | "all";
type ComposerMode = "reply" | "forward" | "note";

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

function threadDisplaySubject(
  subject: string | null,
  contactName: string | null,
  contactEmail: string | null,
): string {
  return subject ?? contactName ?? contactEmail ?? "(sem assunto)";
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
  const label =
    message.direction === "inbound"
      ? (contactName ?? contactEmail ?? "Contato")
      : (message.authorName ?? "Você");
  const snippet =
    message.kind === "note" ? `Nota interna: ${message.body ?? ""}` : (message.body ?? "");
  return (
    <button
      type="button"
      onClick={onExpand}
      data-testid="email-message-collapsed"
      className="flex items-center gap-2.5 rounded-md border border-border bg-neutral-50 px-3 py-2 text-left hover:bg-neutral-100"
    >
      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-mist font-sans text-[9px] font-bold text-accent">
        {label.slice(0, 2).toUpperCase()}
      </span>
      <span className="flex-shrink-0 font-sans text-[11.5px] font-semibold text-text-soft">
        {label}
      </span>
      <span className="flex-1 truncate font-sans text-[11.5px] text-text-muted">{snippet}</span>
      <span className="flex-shrink-0 font-sans text-[10.5px] text-text-muted">
        {formatTimestamp(message.sentAt)}
      </span>
    </button>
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
 * "Novo e-mail" (botão no cabeçalho, iniciar thread com um contato NOVO do zero) fica
 * desabilitado com tooltip explicando o motivo: não existe `POST /communications` — o
 * backend só sabe responder dentro de uma comunicação já existente
 * (`POST /communications/:id/messages`). Criar isso é trabalho de backend novo, fora desta
 * rodada — botão fingido/fake teria sido pior que não ter o botão.
 */
export function EmailQueueView() {
  const { user: shellUser, organization: shellOrganization } = useShellData();
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const queue = useCommunicationsQueue({ search: debouncedSearch });
  // Fase 21 (doc 12 §3, Tema 8 Parte B) — deep link real do sino de notificações
  // ("comunicação inbound nova"): `?communicationId=` abre a thread certa direto, sem
  // depender do comportamento padrão de selecionar a 1ª da fila.
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("communicationId"),
  );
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
  const byFolder = allEmails.filter((c) => {
    if (folder === "inbox") return c.lastMessageDirection !== "outbound";
    if (folder === "sent") return c.lastMessageDirection === "outbound";
    return true;
  });
  const emails = statusFilter ? byFolder.filter((c) => c.status === statusFilter) : byFolder;
  const selected = allEmails.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    const first = emails[0];
    if (
      !queue.loading &&
      (selectedId === null || !emails.some((e) => e.id === selectedId)) &&
      first
    ) {
      setSelectedId(first.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `emails` é um array novo a cada render (filter); reagir a `queue.data`/`selectedId`/pasta/status evita loop
  }, [queue.loading, queue.data, selectedId, folder, statusFilter]);

  useEffect(() => {
    setComposerOpen(false);
    setCcBccVisible(false);
    setCc("");
    setBcc("");
    setNoteBody("");
    setBodyHtml("");
    setExpandedMessageIds(new Set());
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
    if (!selected) return;
    setComposerMode(mode);
    setComposerOpen(true);
    setComposerSeq((n) => n + 1);
    setCcBccVisible(false);
    setCc("");
    setBcc("");
    const displaySubject = threadDisplaySubject(
      selected.subject,
      selected.contactName,
      selected.contactEmail,
    );
    if (mode === "reply") {
      setTo(selected.contactEmail ?? "");
      setSubject(`Re: ${displaySubject}`);
    } else if (mode === "forward") {
      setTo("");
      setSubject(`Fwd: ${displaySubject}`);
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

  const sendDisabled =
    sending || (composerMode === "note" ? !noteBody.trim() : !htmlToPlainTextFallback(bodyHtml));
  const olderMessages = messages.slice(0, -1);
  const latestMessage = messages[messages.length - 1];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center gap-3 border-b border-border bg-surface px-4 py-1.5">
        <h1 className="flex-shrink-0 font-sans text-[13px] font-semibold text-text">E-Mail</h1>
        <Input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Buscar por assunto, contato ou conteúdo…"
          data-testid="email-search-input"
          className="w-72"
        />
        <span className="flex-1" />
        <Button
          variant="primary"
          disabled
          title="Criar e-mail para um novo contato requer um endpoint de backend que ainda não existe (POST /communications) — fora de escopo desta rodada. Responda uma thread já existente na lista."
          data-testid="email-new-button"
        >
          + Novo e-mail
        </Button>
      </div>

      {queue.loading ? (
        <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div
            className="flex w-44 flex-shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-neutral-50 p-2.5"
            data-testid="email-folder-rail"
          >
            {(["inbox", "sent", "all"] as Folder[]).map((f) => (
              <button
                key={f}
                type="button"
                data-testid={`email-folder-${f}`}
                onClick={() => setFolder(f)}
                className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-sans text-[12.5px] ${
                  folder === f
                    ? "bg-mist font-semibold text-accent"
                    : "text-text-soft hover:bg-neutral-100"
                }`}
              >
                {FOLDER_LABEL[f]}
                <span className="font-mono text-[10.5px] text-text-muted">{folderCounts[f]}</span>
              </button>
            ))}
            <div className="mt-2.5 px-2.5 pb-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-text-muted">
              Status
            </div>
            {(["aguardando_humano", "em_atendimento", "resolvida"] as CommunicationStatus[]).map(
              (status) => (
                <button
                  key={status}
                  type="button"
                  data-testid={`email-status-filter-${status}`}
                  onClick={() => setStatusFilter((current) => (current === status ? null : status))}
                  className={`flex items-center gap-2 rounded-md px-2.5 py-1 text-left font-sans text-[11.5px] ${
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

          {emails.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                title={debouncedSearch ? "Nenhum e-mail encontrado" : "Nenhum e-mail nesta pasta"}
                description={
                  debouncedSearch
                    ? "Nenhuma thread bate com essa busca."
                    : "A fila fica vazia até a primeira mensagem real chegar por e-mail (IMAP/SMTP ou OAuth Google/Microsoft já religados)."
                }
              />
            </div>
          ) : (
            <>
              <div
                className="flex w-72 flex-shrink-0 flex-col overflow-y-auto border-r border-border"
                data-testid="email-thread-list"
              >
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
                        {threadDisplaySubject(
                          communication.subject,
                          communication.contactName,
                          communication.contactEmail,
                        )}
                      </span>
                      <Badge variant={STATUS_VARIANT[communication.status]}>
                        {STATUS_LABEL[communication.status]}
                      </Badge>
                    </div>
                    <span className="truncate font-sans text-[12px] text-text-muted">
                      {communication.contactName ?? communication.contactEmail ?? "—"}
                    </span>
                    <span className="truncate font-sans text-[12px] text-text-muted">
                      {communication.lastMessagePreview ?? "—"}
                    </span>
                    <span className="font-sans text-[11px] text-text-muted">
                      {formatTimestamp(communication.lastMessageAt)}
                    </span>
                  </button>
                ))}
              </div>

              <div className="relative flex min-w-0 flex-1 flex-col" data-testid="email-reader">
                {selected ? (
                  <>
                    <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                      <div className="flex flex-col">
                        <span className="font-sans text-[14px] font-semibold text-text">
                          {threadDisplaySubject(
                            selected.subject,
                            selected.contactName,
                            selected.contactEmail,
                          )}
                        </span>
                        <span className="font-sans text-[11px] text-text-muted">
                          {selected.contactName ? `${selected.contactName} · ` : ""}
                          {selected.contactEmail ?? "sem e-mail de contato"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={STATUS_VARIANT[selected.status]}>
                          {STATUS_LABEL[selected.status]}
                        </Badge>
                        {!selected.assigneeUserId ? (
                          <Button
                            variant="secondary"
                            className="h-7 px-2.5 text-xs"
                            onClick={handleClaim}
                          >
                            Assumir
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
                      {messagesLoading ? (
                        <SkeletonStack widths={["40%", "60%", "30%"]} />
                      ) : messages.length === 0 ? (
                        <span className="font-sans text-[12px] text-text-muted">
                          Nenhuma mensagem nesta thread ainda.
                        </span>
                      ) : (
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
                                onExpand={() =>
                                  setExpandedMessageIds((prev) => new Set(prev).add(message.id))
                                }
                              />
                            ),
                          )}
                          {latestMessage ? (
                            <MessageCard message={latestMessage} selected={selected} />
                          ) : null}
                        </>
                      )}
                    </div>

                    {feedback ? (
                      <p className="px-4 font-sans text-[12px] text-text-soft">{feedback}</p>
                    ) : null}

                    {!composerOpen ? (
                      <div className="flex flex-shrink-0 gap-2 border-t border-border p-3">
                        <Button variant="primary" onClick={() => openComposer("reply")}>
                          Responder
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => openComposer("forward")}
                          data-testid="email-forward-button"
                        >
                          Encaminhar
                        </Button>
                        <Button variant="secondary" onClick={() => openComposer("note")}>
                          Nota interna
                        </Button>
                      </div>
                    ) : null}

                    {composerOpen ? (
                      <div
                        className="absolute inset-y-0 right-0 z-10 flex w-[600px] max-w-[92%] flex-col border-l border-border bg-surface shadow-[-4px_0_24px_rgba(22,50,79,0.12)]"
                        data-testid="email-compose-panel"
                      >
                        <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                          <h3 className="font-sans text-[13px] font-semibold text-text">
                            {composerMode === "note"
                              ? "Nota interna"
                              : composerMode === "forward"
                                ? "Encaminhar"
                                : "Responder"}
                          </h3>
                          <button
                            type="button"
                            onClick={() => setComposerOpen(false)}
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

                        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
                          {composerMode !== "note" ? (
                            <>
                              <div className="flex items-center gap-2 border-b border-border pb-2">
                                <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">
                                  Para
                                </span>
                                <Input
                                  value={to}
                                  onChange={(event) => setTo(event.target.value)}
                                  placeholder="destinatario@exemplo.com"
                                  className="flex-1"
                                />
                                {!ccBccVisible ? (
                                  <button
                                    type="button"
                                    onClick={() => setCcBccVisible(true)}
                                    className="flex-shrink-0 font-sans text-[11px] text-accent"
                                  >
                                    Cc/Cco
                                  </button>
                                ) : null}
                              </div>
                              {ccBccVisible ? (
                                <>
                                  <div className="flex items-center gap-2 border-b border-border pb-2">
                                    <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">
                                      Cc
                                    </span>
                                    <Input
                                      value={cc}
                                      onChange={(event) => setCc(event.target.value)}
                                      placeholder="cc@exemplo.com"
                                      className="flex-1"
                                    />
                                  </div>
                                  <div className="flex items-center gap-2 border-b border-border pb-2">
                                    <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">
                                      Cco
                                    </span>
                                    <Input
                                      value={bcc}
                                      onChange={(event) => setBcc(event.target.value)}
                                      placeholder="cco@exemplo.com"
                                      className="flex-1"
                                    />
                                  </div>
                                </>
                              ) : null}
                              <div className="flex items-center gap-2 border-b border-border pb-2">
                                <span className="w-10 flex-shrink-0 font-sans text-[11px] text-text-muted">
                                  Assunto
                                </span>
                                <Input
                                  value={subject}
                                  onChange={(event) => setSubject(event.target.value)}
                                  className="flex-1"
                                />
                              </div>
                              <RichTextEditor
                                key={composerSeq}
                                initialHtml={initialBodyHtml}
                                onChangeHtml={setBodyHtml}
                                ariaLabel="Corpo do e-mail"
                              />
                            </>
                          ) : (
                            <textarea
                              value={noteBody}
                              onChange={(event) => setNoteBody(event.target.value)}
                              placeholder="Escreva uma nota interna…"
                              className="min-h-[140px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
                            />
                          )}
                        </div>

                        <div className="flex flex-shrink-0 justify-end gap-2 border-t border-border p-3">
                          <Button variant="secondary" onClick={() => setComposerOpen(false)}>
                            Cancelar
                          </Button>
                          <Button
                            variant="primary"
                            disabled={sendDisabled}
                            onClick={handleSend}
                            data-testid="email-send-button"
                          >
                            {sending
                              ? "Enviando…"
                              : composerMode === "note"
                                ? "Adicionar nota"
                                : "Enviar"}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-[12px] text-text-muted">
                    Selecione um e-mail.
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MessageCard({
  message,
  selected,
}: {
  message: CommunicationMessageDto;
  selected: { contactName: string | null; contactEmail: string | null };
}) {
  return (
    <div
      data-testid="email-message-card"
      className="rounded-md border border-border bg-surface p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-sans text-[12px] font-semibold text-text">
          {message.direction === "inbound"
            ? (selected.contactName ?? selected.contactEmail ?? "Contato")
            : (message.authorName ?? "Você")}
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
        <EmailBodyHtml
          messageId={message.id}
          html={message.bodyHtml}
          attachments={message.attachments}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words font-sans text-[13px] text-text">
          {message.body}
        </p>
      )}
      {message.kind !== "note" ? (
        <MessageAttachments messageId={message.id} attachments={message.attachments} />
      ) : null}
    </div>
  );
}
