import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Button, EmptyState, SidePanel, SkeletonStack, Textarea } from "design-system";
import { ApiError } from "../api/client.js";
import {
  createCopilotConversation,
  getCopilotConversation,
  getCopilotRun,
  listCopilotConversations,
  sendCopilotMessage,
  type CopilotMessage,
} from "../api/copilot.js";
import { clearStoredCopilotConversationId, getStoredCopilotConversationId, setStoredCopilotConversationId } from "./copilotStorage.js";
import { CopilotIcon, SendIcon } from "./icons.js";
import type { ShellUser } from "./useSession.js";

export interface CopilotWidgetProps {
  user: ShellUser | null;
}

/**
 * Só reconhece `[texto](/rota)` — não é um parser markdown completo (doc 12 Fase 20, contrato
 * do copiloto assume só este padrão para links de navegação nas respostas do agente). Exige
 * que a ROTA capturada comece com "/" para nunca virar um link externo disfarçado — mas
 * tolera um prefixo `https?://qualquer-host` opcional ANTES da rota e o descarta na
 * captura (grupo 2 é sempre só o caminho relativo). Achado real de validação e2e (Fase 20,
 * doc 12): o modelo por vezes devolve `[texto](https://www.example.com/app/opportunities/id)`
 * em vez de `[texto](/app/opportunities/id)` apesar do system prompt pedir a rota exata —
 * sem esta tolerância o link inteiro cai para texto plano (nenhum `<a>` real), quebrando o
 * critério "link real navegável" mesmo com o dado da tool 100% correto. `Link to={match[2]}`
 * do TanStack Router sempre navega internamente pelo caminho capturado — o host inventado
 * pelo modelo nunca é usado para nada, nunca vira navegação externa real. Achado de
 * segurança real (revisão independente, Fase 20): o grupo de captura original aceitava
 * "//host/..." (URL protocol-relative) como se fosse rota interna, porque só exigia
 * começar com UMA barra — o "(?!barra)" logo após a primeira barra fecha essa brecha de
 * phishing (link com aparência de navegação interna saindo para domínio externo).
 */
const MARKDOWN_LINK_PATTERN = /\[([^\]]+)\]\(\s*(?:https?:\/\/[^\/\s)]+)?\s*(\/(?!\/)[^\s)]+?)\s*\)/g;

function renderMessageContent(content: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(MARKDOWN_LINK_PATTERN);
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<span key={key++}>{content.slice(lastIndex, match.index)}</span>);
    }
    nodes.push(
      <Link
        key={key++}
        to={match[2]}
        className="font-semibold text-accent underline underline-offset-2 hover:text-accent-hover"
      >
        {match[1]}
      </Link>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    nodes.push(<span key={key++}>{content.slice(lastIndex)}</span>);
  }
  return nodes;
}

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 60_000;

function extractErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

/**
 * Copiloto flutuante (Fase 20, doc 12 do plano de fidelidade de interface) — botão
 * discreto no canto inferior direito + painel lateral persistente de chat, montado uma
 * única vez em `AppShellLayout` (ao lado do `CommandMenu`, mesma âncora) para cobrir toda
 * página autenticada sem precisar tocar em cada rota.
 *
 * Diferente do `CommandMenu` (fecha ao escolher um item): este painel permanece aberto
 * durante a conversa — fechar (Escape ou clique fora, via `SidePanel.Overlay`/Radix Dialog)
 * só esconde a UI, nunca apaga a conversa. Reabrir (mesmo depois de F5) recarrega o
 * histórico real via `GET /copilot/conversations/:id`.
 *
 * Backend (`apps/api/copilot`, `infra/temporal`) é implementado em paralelo por outro
 * agente — este componente só consome o contrato combinado (`api/copilot.ts`); nenhum
 * endpoint foi tocado aqui.
 */
export function CopilotWidget({ user }: CopilotWidgetProps) {
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [pollingRunId, setPollingRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasLoadedRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollStartRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Carrega o histórico só na primeira vez que o painel é aberto (nunca ao só montar o
  // widget) — não cria conversa vazia, só lê o que já existe: id salvo no `localStorage`
  // deste usuário (`copilotStorage.ts`) ou, na ausência dele (ex. outro navegador, ou
  // primeiro F5 depois de limpar o storage), a conversa mais recente do usuário via
  // `GET /copilot/conversations`.
  useEffect(() => {
    if (!open || hasLoadedRef.current || !user) return;
    hasLoadedRef.current = true;
    setLoadingHistory(true);
    setError(null);

    async function loadInitialConversation(currentUser: ShellUser) {
      const storedId = getStoredCopilotConversationId(currentUser.id);
      if (storedId) {
        try {
          const detail = await getCopilotConversation(storedId);
          setConversationId(detail.id);
          setMessages(detail.messages);
          return;
        } catch {
          // Conversa salva não existe mais no backend (ex. expirou/foi removida) — não
          // trava o widget, cai para a busca da mais recente abaixo.
          clearStoredCopilotConversationId(currentUser.id);
        }
      }
      const conversations = await listCopilotConversations();
      const mostRecent = conversations[0];
      if (mostRecent) {
        const detail = await getCopilotConversation(mostRecent.id);
        setConversationId(detail.id);
        setMessages(detail.messages);
        setStoredCopilotConversationId(currentUser.id, detail.id);
      }
    }

    loadInitialConversation(user)
      .catch((loadError) => {
        setError(extractErrorMessage(loadError, "Não foi possível carregar o histórico da conversa."));
      })
      .finally(() => setLoadingHistory(false));
  }, [open, user]);

  // Polling do run em execução (mesmo padrão de `AdminAiAgentCommunicationTestPage.tsx`:
  // `setInterval` com ref para limpeza, não um loop assíncrono com `sleep`), com timeout de
  // 60s para não ficar preso indefinidamente se o worker travar.
  useEffect(() => {
    if (!pollingRunId || !conversationId) return;
    const runId = pollingRunId;
    const activeConversationId = conversationId;
    pollStartRef.current = Date.now();

    function stopPolling() {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    }

    pollTimerRef.current = window.setInterval(() => {
      if (Date.now() - pollStartRef.current > POLL_TIMEOUT_MS) {
        stopPolling();
        setPollingRunId(null);
        setSending(false);
        setError("O copiloto demorou para responder. Tente novamente em instantes.");
        return;
      }
      getCopilotRun(runId)
        .then((run) => {
          if (run.status === "em_execucao") return;
          stopPolling();
          setPollingRunId(null);
          setSending(false);
          if (run.status === "erro") {
            setError("O copiloto encontrou um erro ao responder.");
            return;
          }
          return getCopilotConversation(activeConversationId).then((detail) => setMessages(detail.messages));
        })
        .catch((pollError) => {
          stopPolling();
          setPollingRunId(null);
          setSending(false);
          setError(extractErrorMessage(pollError, "Não foi possível verificar a resposta do copiloto."));
        });
    }, POLL_INTERVAL_MS);

    return stopPolling;
  }, [pollingRunId, conversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, pollingRunId]);

  async function handleSend() {
    const content = draft.trim();
    if (!content || sending || pollingRunId || !user) return;

    setDraft("");
    setError(null);
    setSending(true);
    const optimisticMessage: CopilotMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    setMessages((current) => [...current, optimisticMessage]);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const created = await createCopilotConversation();
        activeConversationId = created.id;
        setConversationId(activeConversationId);
        setStoredCopilotConversationId(user.id, activeConversationId);
      }
      const { runId } = await sendCopilotMessage(activeConversationId, content);
      setPollingRunId(runId);
    } catch (sendError) {
      setSending(false);
      setError(extractErrorMessage(sendError, "Não foi possível enviar a mensagem."));
    }
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  }

  const waitingForReply = sending || pollingRunId !== null;
  const firstName = user?.name?.split(" ")[0];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={waitingForReply ? "Abrir copiloto — aguardando resposta" : "Abrir copiloto"}
        className="fixed bottom-5 right-5 z-30 flex h-12 w-12 items-center justify-center rounded-full border border-transparent bg-accent text-accent-contrast shadow-ds-panel transition-colors hover:bg-accent-hover"
      >
        <CopilotIcon style={{ stroke: "var(--accent-contrast)" }} />
        {waitingForReply ? (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 h-2.5 w-2.5 animate-pulse rounded-full border-2 border-surface bg-warning"
          />
        ) : null}
      </button>

      <SidePanel.Overlay
        open={open}
        onOpenChange={setOpen}
        title="Copiloto"
        subtitle={firstName ? `Olá, ${firstName} — pergunte sobre leads, oportunidades e tarefas` : undefined}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
            {loadingHistory ? (
              <SkeletonStack widths={["55%", "70%", "40%"]} />
            ) : messages.length === 0 ? (
              <EmptyState
                title="Como posso ajudar?"
                description="Pergunte sobre leads, oportunidades, tarefas ou peça um resumo do seu dia."
              />
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  data-testid="copilot-message-bubble"
                  className={
                    message.role === "user"
                      ? "max-w-[85%] self-end rounded-lg bg-accent px-3 py-2 font-sans text-[13px] text-accent-contrast"
                      : "max-w-[85%] self-start rounded-lg bg-mist px-3 py-2 font-sans text-[13px] text-text"
                  }
                >
                  <p className="whitespace-pre-wrap break-words">{renderMessageContent(message.content)}</p>
                </div>
              ))
            )}
            {pollingRunId ? (
              <div className="self-start rounded-lg bg-mist px-3 py-2 font-sans text-[13px] text-text-muted">Digitando…</div>
            ) : null}
            <div ref={messagesEndRef} />
          </div>

          {error ? (
            <p role="alert" className="border-t border-border px-4 py-2 font-sans text-[12px] text-danger">
              {error}
            </p>
          ) : null}

          <div className="flex flex-shrink-0 items-end gap-2 border-t border-border p-3">
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
              placeholder="Escreva uma mensagem…"
              rows={2}
              disabled={waitingForReply || !user}
              className="flex-1 resize-none"
            />
            <Button
              variant="primary"
              aria-label="Enviar mensagem"
              disabled={!draft.trim() || waitingForReply || !user}
              onClick={() => void handleSend()}
            >
              <SendIcon style={{ stroke: "var(--accent-contrast)" }} />
            </Button>
          </div>
        </div>
      </SidePanel.Overlay>
    </>
  );
}
