import type { ReactNode } from "react";
import { usePodeEscrever } from "../../shared/permissao.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, EmptyState, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  claimCommunication,
  updateCommunicationStatus,
  listCommunicationMessages,
  sendCommunicationMessage,
  type CommunicationDto,
  type CommunicationMessageDto,
} from "../../api/communications.js";
import { useCommunicationsQueue } from "./useCommunicationsQueue.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  EmailBodyHtml,
  MessageAttachments,
  STATUS_LABEL,
  STATUS_VARIANT,
  formatTimestamp,
} from "./communications-shared.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
/**
 * Fase 2.5 (doc 18 §2.5 item 1): sidebar de threads, extraída de `CommunicationsQueueView`
 * (cc45 → decomposto em subcomponentes). Nenhuma marcação JSX mudou.
 */
function ThreadList({
  communications,
  selectedId,
  onSelect,
}: {
  communications: CommunicationDto[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex w-80 flex-shrink-0 flex-col overflow-y-auto border-r border-border">
      {communications.map((communication) => (
        <button
          key={communication.id}
          type="button"
          onClick={() => onSelect(communication.id)}
          className={`flex flex-col gap-1 border-b border-border px-4 py-3 text-left hover:bg-neutral-50 ${
            selectedId === communication.id ? "bg-mist" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="type-card-title text-text">
              {communication.contactName ?? communication.contactPhone}
            </span>
            <Badge variant={STATUS_VARIANT[communication.status]}>
              {STATUS_LABEL[communication.status]}
            </Badge>
          </div>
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

/** Cabeçalho da thread selecionada (nome/status/assumir) — extraído de `CommunicationsQueueView`. */
function ThreadHeader({
  selected,
  onClaim,
  onStatus,
}: {
  selected: CommunicationDto;
  onClaim: () => void;
  onStatus: () => void;
}) {
  // CRM-AUD2: assumir a conversa exige `business.write`.
  const podeEscrever = usePodeEscrever();
  return (
    <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
      <div className="flex flex-col">
        <span className="type-card-title text-text">
          {selected.contactName ?? selected.contactPhone}
        </span>
        <span className="font-sans type-aux text-text-muted">{selected.contactPhone}</span>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={STATUS_VARIANT[selected.status]}>{STATUS_LABEL[selected.status]}</Badge>
        {podeEscrever && !selected.assigneeUserId ? (
          <Button variant="secondary" className="px-2.5 py-1 type-button-sm" onClick={onClaim}>
            Assumir
          </Button>
        ) : null}
        {podeEscrever ? (
          <Button variant="secondary" className="px-2.5 py-1 type-button-sm" onClick={onStatus}>
            {selected.status === "resolvida" ? "Reabrir" : "Resolver"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function messageBubbleClassName(message: CommunicationMessageDto): string {
  if (message.kind === "note") return "self-center bg-warning-bg text-text-soft";
  if (message.direction === "inbound") return "self-start bg-neutral-100 text-text";
  return "self-end bg-accent text-accent-contrast";
}

/** Uma bolha de mensagem — extraída de `CommunicationsQueueView`. */
function MessageBubble({ message }: { message: CommunicationMessageDto }) {
  return (
    <div
      data-testid="message-bubble"
      className={`max-w-[70%] rounded-lg px-3 py-2 font-sans text-xs ${messageBubbleClassName(message)}`}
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
      <MessageAttachments messageId={message.id} attachments={message.attachments} />
      {/*
        doc 19 Fase 7: `opacity-70` sobre a bolha misturava o texto com o fundo e derrubava o
        contraste para 3,31:1 (medido pelo axe: #778692 sobre #FBF0DD) — abaixo dos 4,5:1
        exigidos, e isso DEPOIS de o token de texto secundário ter sido escurecido nesta mesma
        fase. Opacidade sobre cor de token desfaz a medição que o token carrega: quem escolhe a
        ênfase é a cor, não a transparência.
      */}
      <span className="mt-1 block font-sans type-aux">
        {formatTimestamp(message.sentAt)}
        {message.deliveryStatus ? ` · ${message.deliveryStatus}` : ""}
      </span>
    </div>
  );
}

/** Lista de mensagens (ou skeleton/vazio) — extraída de `CommunicationsQueueView`. */
function MessageThread({
  messages,
  messagesLoading,
}: {
  messages: CommunicationMessageDto[];
  messagesLoading: boolean;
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
      {messages.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}
    </>
  );
}

/** Composer de resposta/nota interna — extraído de `CommunicationsQueueView`. */
function Composer({
  composerMode,
  draft,
  sending,
  onComposerModeChange,
  onDraftChange,
  onSend,
}: {
  composerMode: "reply" | "note";
  draft: string;
  sending: boolean;
  onComposerModeChange: (mode: "reply" | "note") => void;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}) {
  return (
    <div className="flex flex-shrink-0 flex-col gap-2 border-t border-border p-3 pb-[76px]">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onComposerModeChange("reply")}
          className={`inline-flex min-h-6 items-center font-sans text-xs ${composerMode === "reply" ? "font-semibold text-accent" : "text-text-muted"}`}
        >
          Responder
        </button>
        <button
          type="button"
          onClick={() => onComposerModeChange("note")}
          className={`inline-flex min-h-6 items-center font-sans text-xs ${composerMode === "note" ? "font-semibold text-accent" : "text-text-muted"}`}
        >
          Nota interna
        </button>
      </div>
      <textarea
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        placeholder={
          composerMode === "note" ? "Escreva uma nota interna…" : "Escreva uma resposta…"
        }
        className="min-h-[64px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-xs text-text focus:border-accent"
      />
      <div className="flex justify-end">
        <Button variant="primary" disabled={sending || !draft.trim()} onClick={onSend}>
          {sending ? "Enviando…" : composerMode === "note" ? "Adicionar nota" : "Enviar"}
        </Button>
      </div>
    </div>
  );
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
 * Fase 8 do doc 19: os três estados que NÃO são "a fila carregou" saem do JSX do componente.
 *
 * A cadeia `carregando ? … : erro ? … : vazia ? … : conteúdo` custava três ternários aninhados
 * dentro de uma função que já passava do limite de complexidade cognitiva do lint do `web`
 * (onde a regra é erro, não warning). Extraída, a chamada vira um `??` — e a ordem, que é a
 * parte que importa, fica declarada num lugar só: **erro antes de vazio**, porque quem não
 * conseguiu ler não sabe se há algo do outro lado (§5.1.5).
 */
function estadoDeCargaDaFila(estado: {
  carregando: boolean;
  erro: string | null;
  vazia: boolean;
  emptyTitle: string;
  emptyDescription: string;
}): ReactNode | null {
  if (estado.carregando) {
    return (
      <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }
  if (estado.erro) {
    return (
      <div className="p-6">
        <InlineError message={estado.erro} variant="banner" />
      </div>
    );
  }
  if (estado.vazia) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState title={estado.emptyTitle} description={estado.emptyDescription} />
      </div>
    );
  }
  return null;
}

export function CommunicationsQueueView({
  pageTitle,
  emptyTitle,
  emptyDescription,
  channelFilter,
}: CommunicationsQueueViewProps) {
  const criar = useChaveDeCriacao();
  // CRM-AUD2: responder e anotar exigem `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();
  const queue = useCommunicationsQueue();
  // Fase 21 (doc 12 §3, Tema 8 Parte B) — deep link real do sino de notificações
  // ("comunicação inbound nova"): `?communicationId=` abre a thread certa direto, sem
  // depender do comportamento padrão de selecionar a 1ª da fila.
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("communicationId"),
  );
  const [draft, setDraft] = useState("");
  const [composerMode, setComposerMode] = useState<"reply" | "note">("reply");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const allCommunications = queue.data ?? [];
  const communications = channelFilter
    ? allCommunications.filter((c) => c.channel === channelFilter)
    : allCommunications;
  const selected = communications.find((c) => c.id === selectedId) ?? null;

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): não é um "buscar ao montar" (não é candidato a
   * `useAsyncData`) — é seleção de UI derivada. Migrado de `useEffect` com
   * `setSelectedId(first.id)` síncrono no corpo (achado real de `react-hooks/set-state-in-
   * effect`) para ajuste de estado DURANTE o render, mesmo padrão já documentado em
   * `useAsyncData.ts`/`useCommunicationsQueue.ts`: a condição (`selectedId === null`) deixa
   * de valer assim que `setSelectedId` roda, então converge sem loop.
   */
  const firstCommunicationId = communications[0]?.id ?? null;
  if (!queue.loading && selectedId === null && firstCommunicationId) {
    setSelectedId(firstCommunicationId);
  }

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `cancelled`/`setMessagesLoading`
   * manuais para `useAsyncData` — caso puro de "buscar quando `selectedId` muda".
   */
  const messagesQuery = useAsyncData<CommunicationMessageDto[]>(async () => {
    if (!selectedId) return [];
    return await listCommunicationMessages(selectedId);
  }, [selectedId]);
  const messages = messagesQuery.data ?? [];
  const messagesLoading = messagesQuery.loading;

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

  async function handleSend() {
    if (!selected || !draft.trim()) return;
    setSending(true);
    try {
      await criar((chave) =>
        sendCommunicationMessage(
          selected.id,
          { body: draft.trim(), kind: composerMode === "note" ? "note" : "text" },
          chave,
        ),
      );
      setDraft("");
      messagesQuery.refetch();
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
        <h2 className="type-card-title text-text">{pageTitle}</h2>
      </div>

      {estadoDeCargaDaFila({
        carregando: queue.loading,
        erro: queue.erroDeCarregamento,
        vazia: communications.length === 0,
        emptyTitle,
        emptyDescription,
      }) ?? (
        <div className="flex min-h-0 flex-1">
          <ThreadList
            communications={communications}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />

          <div className="flex min-w-0 flex-1 flex-col">
            {selected ? (
              <>
                <ThreadHeader selected={selected} onClaim={handleClaim} onStatus={handleStatus} />

                <div
                  role="region"
                  aria-label="Histórico da conversa"
                  tabIndex={0}
                  className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
                >
                  <MessageThread messages={messages} messagesLoading={messagesLoading} />
                </div>

                {feedback ? (
                  <p className="px-4 font-sans type-aux text-text-soft">{feedback}</p>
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
                {podeEscrever ? (
                  <Composer
                    composerMode={composerMode}
                    draft={draft}
                    sending={sending}
                    onComposerModeChange={setComposerMode}
                    onDraftChange={setDraft}
                    onSend={handleSend}
                  />
                ) : null}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center type-aux text-text-muted">
                Selecione uma conversa.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
