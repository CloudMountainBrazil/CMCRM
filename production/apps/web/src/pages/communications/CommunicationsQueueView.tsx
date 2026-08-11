import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import { Badge, Button, EmptyState, SkeletonStack, type BadgeVariant } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  claimCommunication,
  downloadCommunicationAttachment,
  listCommunicationMessages,
  sendCommunicationMessage,
  type CommunicationMessageAttachmentDto,
  type CommunicationMessageDto,
  type CommunicationStatus,
} from "../../api/communications.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";

function formatBytes(sizeBytesStr: string): string {
  const bytes = Number(sizeBytesStr);
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ATTACHMENT_SCAN_LABEL: Record<CommunicationMessageAttachmentDto["scanStatus"], string> = {
  pendente: "verificando…",
  limpo: "",
  infectado: "bloqueado (infectado)",
  erro: "bloqueado (falha no scan)",
};

/**
 * Fase 12 (doc 12), "interface de leitura" — download real via `fetch` autenticado (não um
 * `<a href>` direto: o endpoint exige Bearer token, `apiDownload` já cuida disso) +
 * `URL.createObjectURL` para disparar o download do navegador de verdade.
 */
async function handleDownloadAttachment(messageId: string, attachment: CommunicationMessageAttachmentDto): Promise<void> {
  try {
    const { blob, fileName } = await downloadCommunicationAttachment(messageId, attachment.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    window.alert(err instanceof ApiError ? err.message : "Não foi possível baixar o anexo.");
  }
}

/**
 * Fase 12 (doc 12), achado real reportado pelo proprietário do produto testando um e-mail
 * real: imagens embutidas na assinatura (`<img src="cid:...">`, referenciadas pelo
 * `Content-ID` do anexo) apareciam como ícone de imagem quebrada + texto alternativo cru —
 * nenhum navegador sabe resolver um `cid:` sozinho. O anexo já é gravado/escaneado real
 * (`content_id` exposto no DTO desde esta correção); aqui a gente troca `cid:<id>` pelo blob
 * real do anexo (buscado autenticado, mesmo `downloadCommunicationAttachment` do botão de
 * download) ANTES de sanitizar/renderizar — só depois disso o HTML fica pronto pra tela.
 * Enquanto resolve, mostra um esqueleto — nunca a imagem quebrada.
 */
function EmailBodyHtml({ messageId, html, attachments }: { messageId: string; html: string; attachments: CommunicationMessageAttachmentDto[] }) {
  const [resolvedHtml, setResolvedHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const blobUrls: string[] = [];

    async function resolve() {
      let working = html;
      const cidAttachments = attachments.filter((a) => a.contentId && a.scanStatus === "limpo");
      for (const attachment of cidAttachments) {
        const cidPattern = new RegExp(`cid:${attachment.contentId}`, "gi");
        if (!cidPattern.test(working)) continue;
        try {
          const { blob } = await downloadCommunicationAttachment(messageId, attachment.id);
          const blobUrl = URL.createObjectURL(blob);
          blobUrls.push(blobUrl);
          working = working.replace(new RegExp(`cid:${attachment.contentId}`, "gi"), blobUrl);
        } catch {
          // Anexo não resolvido — a referência `cid:` fica como está; o navegador mostra
          // imagem quebrada só para ESSA imagem específica, nunca trava o resto da mensagem.
        }
      }
      if (!cancelled) setResolvedHtml(DOMPurify.sanitize(working, { ADD_ATTR: ["target"] }));
    }

    void resolve();
    return () => {
      cancelled = true;
      for (const url of blobUrls) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `attachments` é um array novo a cada render do pai; reagir só a messageId/html evita loop
  }, [messageId, html]);

  if (resolvedHtml === null) {
    return <SkeletonStack widths={["70%", "50%"]} />;
  }
  return <div className="email-html-body max-w-full overflow-x-auto break-words" dangerouslySetInnerHTML={{ __html: resolvedHtml }} />;
}

function MessageAttachments({ messageId, attachments }: { messageId: string; attachments: CommunicationMessageAttachmentDto[] }) {
  if (attachments.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-black/10 pt-2">
      {attachments.map((attachment) => {
        const downloadable = attachment.scanStatus === "limpo";
        return (
          <button
            key={attachment.id}
            type="button"
            disabled={!downloadable}
            onClick={() => void handleDownloadAttachment(messageId, attachment)}
            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-sans text-[11.5px] ${
              downloadable ? "cursor-pointer hover:bg-black/5" : "cursor-not-allowed opacity-60"
            }`}
            title={downloadable ? "Baixar anexo" : ATTACHMENT_SCAN_LABEL[attachment.scanStatus]}
          >
            <span className="truncate">📎 {attachment.fileName}</span>
            <span className="flex-shrink-0 opacity-70">{ATTACHMENT_SCAN_LABEL[attachment.scanStatus] || formatBytes(attachment.sizeBytes)}</span>
          </button>
        );
      })}
    </div>
  );
}

const STATUS_LABEL: Record<CommunicationStatus, string> = {
  aguardando_humano: "Aguardando humano",
  em_atendimento: "Em atendimento",
  resolvida: "Resolvida",
};

const STATUS_VARIANT: Record<CommunicationStatus, BadgeVariant> = {
  aguardando_humano: "warning",
  em_atendimento: "success",
  resolvida: "inactive",
};

function formatTimestamp(value: string): string {
  return new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export interface CommunicationsQueueViewProps {
  pageTitle: string;
  emptyTitle: string;
  emptyDescription: string;
  /**
   * Fase 11.4 Parte C: filtro client-side sobre a MESMA fila real já buscada por
   * `useCommunicationsQueue` (sem endpoint novo, sem paginação server-side hoje — filtrar em
   * memória aqui não tem o problema que doc 10 §3 registra para busca paginada). `undefined`
   * = sem filtro (comportamento originalmente único desta tela, preservado por
   * `CommunicationsPage`, canal misto WhatsApp+e-mail).
   */
  channelFilter?: string;
}

/**
 * Fase 5 (doc 10 §3): fila real de Comunicações — evolução do `CommunicationsPage.tsx` do
 * protótipo (Gate D, `mock-data`), agora com dado real via polling (mesmo padrão de
 * `TasksPage`/`TodayPage`, Fase 4). Escopo desta fase (registrado, doc 10 §6 v1.7): sem
 * credencial real de WhatsApp, a fila real existe mas nasce vazia — a UI mostra o estado
 * vazio real, nunca fixture. Recursos mais elaborados do protótipo (AssociationDialog,
 * ConvertLeadDialog, ContextPanel) ficam fora do escopo desta fase — não fabricados sem o
 * módulo de negócio que os alimentaria de dado real (mesmo princípio de "vazio real nomeando
 * a fase futura", já usado nas abas 360 desde a Fase 2); esta fase entrega o essencial real
 * do critério de validação (doc 10 §3 Fase 5): "mensagem real aparece na fila real da UI".
 *
 * Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md): extraído de
 * `CommunicationsPage` (que virou um wrapper fino, comportamento 100% preservado — ver
 * `communications-queue.spec.ts`) para ser reaproveitado por `MessagesPage`
 * (`channelFilter: "whatsapp"`) sem redesenhar a bolha de chat.
 */
export function CommunicationsQueueView({ pageTitle, emptyTitle, emptyDescription, channelFilter }: CommunicationsQueueViewProps) {
  const queue = useCommunicationsQueue();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CommunicationMessageDto[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [composerMode, setComposerMode] = useState<"reply" | "note">("reply");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const allCommunications = queue.data ?? [];
  const communications = channelFilter ? allCommunications.filter((c) => c.channel === channelFilter) : allCommunications;
  const selected = communications.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    const first = communications[0];
    if (!queue.loading && selectedId === null && first) {
      setSelectedId(first.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `communications` é um array novo a cada render (filter); reagir a `queue.data`/`selectedId` evita loop
  }, [queue.loading, queue.data, selectedId]);

  useEffect(() => {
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
    if (!selected || !draft.trim()) return;
    setSending(true);
    try {
      await sendCommunicationMessage(selected.id, { body: draft.trim(), kind: composerMode === "note" ? "note" : "text" });
      setDraft("");
      const refreshed = await listCommunicationMessages(selected.id);
      setMessages(refreshed);
      setFeedback(composerMode === "note" ? "Nota interna adicionada." : "Mensagem enviada.");
      queue.refetch();
    } catch (err) {
      // Fase 5 (doc 10 §3): sem META_ACCESS_TOKEN/META_PHONE_NUMBER_ID reais em env, o envio
      // real falha aqui com um erro real e visível (nunca finge sucesso, doc 00 §5 regra 7).
      setFeedback(err instanceof ApiError ? err.message : "Não foi possível enviar a mensagem.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex-shrink-0 border-b border-border bg-surface px-4 py-1.5">
        <h1 className="font-sans text-[13px] font-semibold text-text">{pageTitle}</h1>
      </div>

      {queue.loading ? (
        <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : communications.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState title={emptyTitle} description={emptyDescription} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-80 flex-shrink-0 flex-col overflow-y-auto border-r border-border">
            {communications.map((communication) => (
              <button
                key={communication.id}
                type="button"
                onClick={() => setSelectedId(communication.id)}
                className={`flex flex-col gap-1 border-b border-border px-4 py-3 text-left hover:bg-neutral-50 ${
                  selectedId === communication.id ? "bg-mist" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-[13px] font-semibold text-text">{communication.contactName ?? communication.contactPhone}</span>
                  <Badge variant={STATUS_VARIANT[communication.status]}>{STATUS_LABEL[communication.status]}</Badge>
                </div>
                <span className="truncate font-sans text-[12px] text-text-muted">{communication.lastMessagePreview ?? "—"}</span>
                <span className="font-sans text-[11px] text-text-muted">{formatTimestamp(communication.lastMessageAt)}</span>
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {selected ? (
              <>
                <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex flex-col">
                    <span className="font-sans text-[13px] font-semibold text-text">{selected.contactName ?? selected.contactPhone}</span>
                    <span className="font-sans text-[11px] text-text-muted">{selected.contactPhone}</span>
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

                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
                  {messagesLoading ? (
                    <SkeletonStack widths={["40%", "60%", "30%"]} />
                  ) : messages.length === 0 ? (
                    <span className="font-sans text-[12px] text-text-muted">Nenhuma mensagem nesta conversa ainda.</span>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message.id}
                        data-testid="message-bubble"
                        className={`max-w-[70%] rounded-lg px-3 py-2 font-sans text-[13px] ${
                          message.kind === "note"
                            ? "self-center bg-warning-bg text-text-soft"
                            : message.direction === "inbound"
                              ? "self-start bg-neutral-100 text-text"
                              : "self-end bg-accent text-accent-contrast"
                        }`}
                      >
                        {message.bodyHtml ? (
                          <EmailBodyHtml messageId={message.id} html={message.bodyHtml} attachments={message.attachments} />
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        )}
                        <MessageAttachments messageId={message.id} attachments={message.attachments} />
                        <span className="mt-1 block font-sans text-[10.5px] opacity-70">
                          {formatTimestamp(message.sentAt)}
                          {message.deliveryStatus ? ` · ${message.deliveryStatus}` : ""}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {feedback ? <p className="px-4 font-sans text-[12px] text-text-soft">{feedback}</p> : null}

                {/*
                 * Achado real de validação e2e (Fase 20, doc 12): este painel preenche a
                 * altura inteira da viewport, então o botão "Enviar"/"Adicionar nota" (flex
                 * justify-end, sem este ajuste) caía exatamente sob o botão flutuante do
                 * copiloto (fixed, bottom-5 right-5, z-30, ~68px de zona ocupada no canto
                 * inferior direito) e ficava com clique interceptado —
                 * `communications-queue.spec.ts` passou a falhar de verdade ("intercepts
                 * pointer events") assim que o copiloto foi montado globalmente em
                 * `AppShellLayout`. `pb-[76px]` reserva espaço real acima dessa zona — única
                 * tela do produto com um composer fixo colado ao rodapé da viewport inteira.
                 */}
                <div className="flex flex-shrink-0 flex-col gap-2 border-t border-border p-3 pb-[76px]">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setComposerMode("reply")}
                      className={`font-sans text-[11px] ${composerMode === "reply" ? "font-semibold text-accent" : "text-text-muted"}`}
                    >
                      Responder
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode("note")}
                      className={`font-sans text-[11px] ${composerMode === "note" ? "font-semibold text-accent" : "text-text-muted"}`}
                    >
                      Nota interna
                    </button>
                  </div>
                  <textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder={composerMode === "note" ? "Escreva uma nota interna…" : "Escreva uma resposta…"}
                    className="min-h-[64px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
                  />
                  <div className="flex justify-end">
                    <Button variant="primary" disabled={sending || !draft.trim()} onClick={handleSend}>
                      {sending ? "Enviando…" : composerMode === "note" ? "Adicionar nota" : "Enviar"}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-[12px] text-text-muted">Selecione uma conversa.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
