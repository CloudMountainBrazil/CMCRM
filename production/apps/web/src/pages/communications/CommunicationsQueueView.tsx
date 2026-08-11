import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  claimCommunication,
  listCommunicationMessages,
  sendCommunicationMessage,
  type CommunicationMessageDto,
} from "../../api/communications.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";
import {
  EmailBodyHtml,
  MessageAttachments,
  STATUS_LABEL,
  STATUS_VARIANT,
  formatTimestamp,
} from "./communications-shared.js";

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
 *
 * Fase 12 ampliada (11/08/2026): esta view é usada SÓ para WhatsApp a partir de agora — a
 * tela de e-mail ganhou visual próprio (`EmailQueueView.tsx`, estilo Outlook, lista+leitor+
 * compose real com assunto/CC/BCC/rich text). Comportamento de WhatsApp aqui é 100%
 * preservado (nenhuma mudança funcional, só extração de `EmailBodyHtml`/`MessageAttachments`/
 * `STATUS_LABEL`/`STATUS_VARIANT`/`formatTimestamp` para `communications-shared.tsx`, para
 * reaproveitar sem duplicar em `EmailQueueView.tsx`).
 */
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

export function CommunicationsQueueView({
  pageTitle,
  emptyTitle,
  emptyDescription,
  channelFilter,
}: CommunicationsQueueViewProps) {
  const queue = useCommunicationsQueue();
  // Fase 21 (doc 12 §3, Tema 8 Parte B) — deep link real do sino de notificações
  // ("comunicação inbound nova"): `?communicationId=` abre a thread certa direto, sem
  // depender do comportamento padrão de selecionar a 1ª da fila.
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("communicationId"),
  );
  const [messages, setMessages] = useState<CommunicationMessageDto[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [composerMode, setComposerMode] = useState<"reply" | "note">("reply");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const allCommunications = queue.data ?? [];
  const communications = channelFilter
    ? allCommunications.filter((c) => c.channel === channelFilter)
    : allCommunications;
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
      await sendCommunicationMessage(selected.id, {
        body: draft.trim(),
        kind: composerMode === "note" ? "note" : "text",
      });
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
                  <span className="font-sans text-[13px] font-semibold text-text">
                    {communication.contactName ?? communication.contactPhone}
                  </span>
                  <Badge variant={STATUS_VARIANT[communication.status]}>
                    {STATUS_LABEL[communication.status]}
                  </Badge>
                </div>
                <span className="truncate font-sans text-[12px] text-text-muted">
                  {communication.lastMessagePreview ?? "—"}
                </span>
                <span className="font-sans text-[11px] text-text-muted">
                  {formatTimestamp(communication.lastMessageAt)}
                </span>
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {selected ? (
              <>
                <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex flex-col">
                    <span className="font-sans text-[13px] font-semibold text-text">
                      {selected.contactName ?? selected.contactPhone}
                    </span>
                    <span className="font-sans text-[11px] text-text-muted">
                      {selected.contactPhone}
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
                      Nenhuma mensagem nesta conversa ainda.
                    </span>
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
                          <EmailBodyHtml
                            messageId={message.id}
                            html={message.bodyHtml}
                            attachments={message.attachments}
                          />
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        )}
                        <MessageAttachments
                          messageId={message.id}
                          attachments={message.attachments}
                        />
                        <span className="mt-1 block font-sans text-[10.5px] opacity-70">
                          {formatTimestamp(message.sentAt)}
                          {message.deliveryStatus ? ` · ${message.deliveryStatus}` : ""}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {feedback ? (
                  <p className="px-4 font-sans text-[12px] text-text-soft">{feedback}</p>
                ) : null}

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
                    placeholder={
                      composerMode === "note"
                        ? "Escreva uma nota interna…"
                        : "Escreva uma resposta…"
                    }
                    className="min-h-[64px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      disabled={sending || !draft.trim()}
                      onClick={handleSend}
                    >
                      {sending
                        ? "Enviando…"
                        : composerMode === "note"
                          ? "Adicionar nota"
                          : "Enviar"}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-[12px] text-text-muted">
                Selecione uma conversa.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
