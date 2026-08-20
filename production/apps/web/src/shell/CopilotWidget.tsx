import { InlineError } from "../shared/InlineError.js";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Dialog as RadixDialog } from "radix-ui";
import { Button, EmptyState, SkeletonStack, Textarea } from "design-system";
import { ApiError } from "../api/client.js";
import {
  createCopilotConversation,
  getCopilotConversation,
  getCopilotRun,
  listCopilotConversations,
  sendCopilotMessage,
  type CopilotMessage,
} from "../api/copilot.js";
import {
  clearStoredCopilotConversationId,
  getStoredCopilotConversationId,
  setStoredCopilotConversationId,
} from "./copilotStorage.js";
import { SendIcon } from "./icons.js";
import type { ShellUser } from "./useSession.js";

export interface CopilotWidgetProps {
  user: ShellUser | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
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
// CMCRM-P1-016 (achado aberto, ver 00-matriz-de-achados.md): sonarjs aponta backtracking
// superlinear (grupos `[^...]+`/`[^...]+?` adjacentes a quantificadores opcionais). Reescrever
// a regex sem testar antes contra os 3 casos já documentados acima (link interno normal,
// bypass "//host" bloqueado, host externo + caminho interno colapsado) arrisca reabrir a
// brecha de phishing já corrigida uma vez — deferido para a Fase 2 (teste de regressão
// primeiro), não corrigido às cegas nesta fase.
/* eslint-disable sonarjs/super-linear-regex -- bloco (não next-line): Prettier pode quebrar
   esta declaração em mais de uma linha e um disable-next-line pontual perderia o alvo. */
const MARKDOWN_LINK_PATTERN =
  /\[([^\]]+)\]\(\s*(?:https?:\/\/[^/\s)]+)?\s*(\/(?!\/)[^\s)]+?)\s*\)/g;
/* eslint-enable sonarjs/super-linear-regex */

function renderMessageContent(content: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // eslint-disable-next-line sonarjs/super-linear-regex -- mesmo padrão de MARKDOWN_LINK_PATTERN acima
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
    nodes.push(<span key={key}>{content.slice(lastIndex)}</span>);
  }
  return nodes;
}

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 60_000;

function extractErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

/**
 * Copiloto (Fase 20, doc 12 do plano de fidelidade de interface) — card flutuante
 * SOBREPOSTO à página (nunca um drawer lateral de altura cheia), montado uma única vez em
 * `AppShellLayout` para cobrir toda página autenticada sem precisar tocar em cada rota.
 *
 * Achado real de UX (2ª correção pós-Fase-20, a pedido do proprietário do produto): a
 * primeira correção já tinha trocado `SidePanel.Overlay` (drawer de altura cheia + scrim)
 * por um card flutuante ancorado no botão — mas o próprio BOTÃO, fixo no canto inferior
 * direito, colidia com conteúdo real de página em alturas de viewport comuns (achado
 * confirmado por varredura automatizada, Playwright, todas as rotas × 3 viewports — ex.
 * `/app/admin/organization`, `/app/admin/integrations`). Um `padding-bottom`/spacer no
 * layout compartilhado NÃO resolve isso: `overflow-y-auto` só transforma padding-bottom em
 * espaço ROLÁVEL extra depois do conteúdo, nunca empurra conteúdo que já cabe na tela para
 * longe do canto. Correção definitiva: o BOTÃO saiu do canto flutuante e foi para dentro do
 * `Topbar` (ao lado do sino, `ShineBorder` real do Kanban marcando o ícone como assistente
 * de IA) — vive no fluxo normal da página, nunca mais sobrepõe nada, em nenhuma tela. Este
 * componente virou controlado (`open`/`onOpenChange` vêm de `AppShellLayout`, mesmo padrão
 * já usado por `searchOpen`/`CommandMenu`) e só renderiza o PAINEL — sem botão próprio. O
 * painel agora ancora perto do ícone no Topbar (`top-16 right-4`), não mais no canto
 * inferior. `RadixDialog` direto, `modal={false}` (fundo nunca escurece nem trava, página
 * continua 100% usável com o copiloto aberto), sem `RadixDialog.Overlay`. Tela cheia só em
 * telas pequenas (abaixo do breakpoint `sm`, onde um card flutuante não cabe).
 *
 * Diferente do `CommandMenu` (fecha ao escolher um item): este painel permanece aberto
 * durante a conversa — fechar (Escape ou clique fora) só esconde a UI, nunca apaga a
 * conversa. Reabrir (mesmo depois de F5) recarrega o histórico real via
 * `GET /copilot/conversations/:id`.
 *
 * Backend (`apps/api/copilot`, `infra/temporal`) é implementado em paralelo por outro
 * agente — este componente só consome o contrato combinado (`api/copilot.ts`); nenhum
 * endpoint foi tocado aqui.
 */
export function CopilotWidget({ user, open, onOpenChange, onPendingChange }: CopilotWidgetProps) {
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
        setError(
          extractErrorMessage(loadError, "Não foi possível carregar o histórico da conversa."),
        );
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

    async function pollOnce() {
      try {
        const run = await getCopilotRun(runId);
        if (run.status === "em_execucao") return;
        stopPolling();
        setPollingRunId(null);
        setSending(false);
        if (run.status === "erro") {
          setError("O copiloto encontrou um erro ao responder.");
          return;
        }
        const detail = await getCopilotConversation(activeConversationId);
        setMessages(detail.messages);
      } catch (pollError) {
        stopPolling();
        setPollingRunId(null);
        setSending(false);
        setError(
          extractErrorMessage(pollError, "Não foi possível verificar a resposta do copiloto."),
        );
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
      void pollOnce();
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

  // Botão vive no `Topbar` (achado de UX pós-Fase-20) — só repassa o estado "aguardando
  // resposta" pra cima, pra ele poder mostrar o indicador mesmo com o painel fechado.
  useEffect(() => {
    onPendingChange?.(waitingForReply);
  }, [waitingForReply, onPendingChange]);

  let conversationBody: ReactNode;
  if (loadingHistory) {
    conversationBody = <SkeletonStack widths={["55%", "70%", "40%"]} />;
  } else if (messages.length === 0) {
    conversationBody = (
      <EmptyState
        title="Como posso ajudar?"
        description="Pergunte sobre leads, oportunidades, tarefas ou peça um resumo do seu dia."
      />
    );
  } else {
    conversationBody = messages.map((message) => (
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
    ));
  }

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <RadixDialog.Portal>
        {/*
         * Card flutuante SOBREPOSTO, nunca um drawer/modal: sem `RadixDialog.Overlay`
         * (nenhum scrim escurecendo o fundo), `modal={false}` no Root (fundo nunca fica
         * inerte — o usuário continua clicando/navegando na página com o copiloto
         * aberto). Ancorado perto do ícone no `Topbar` (`top-16 right-4`, dropdown-style,
         * mesmo espírito do menu de Notificações). Mobile-first: tela cheia por padrão
         * (card flutuante não cabe numa tela pequena); a partir do breakpoint `sm` vira o
         * card flutuante compacto.
         */}
        <RadixDialog.Content className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-surface/75 text-text outline-none backdrop-blur-xl backdrop-saturate-150 sm:inset-auto sm:right-4 sm:top-16 sm:h-[min(620px,calc(100vh-88px))] sm:w-[400px] sm:rounded-xl sm:border sm:border-border/50 sm:shadow-ds-panel">
          <div className="flex flex-shrink-0 flex-col gap-0.5 border-b border-border/50 px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <RadixDialog.Title className="font-sans text-[13px] font-semibold text-text">
                Copiloto
              </RadixDialog.Title>
              <RadixDialog.Close asChild>
                <button
                  type="button"
                  aria-label="Fechar painel"
                  className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-text-muted hover:bg-mist hover:text-text"
                >
                  <CloseIcon />
                </button>
              </RadixDialog.Close>
            </div>
            {firstName ? (
              <RadixDialog.Description className="font-sans text-xs text-text-soft">
                Olá, {firstName} — pergunte sobre leads, oportunidades e tarefas
              </RadixDialog.Description>
            ) : (
              <RadixDialog.Description className="sr-only">
                Converse com o copiloto do CMCRM
              </RadixDialog.Description>
            )}
          </div>

          <div
            role="region"
            aria-label="Conversa com o copiloto"
            tabIndex={0}
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
          >
            {conversationBody}
            {pollingRunId ? (
              <div className="self-start rounded-lg bg-mist px-3 py-2 font-sans text-[13px] text-text-muted">
                Digitando…
              </div>
            ) : null}
            <div ref={messagesEndRef} />
          </div>

          {error ? (
            <InlineError
              message={error}
              className="flex-shrink-0 border-t border-border/50 bg-surface/60 px-4 py-2"
            />
          ) : null}

          <div className="flex flex-shrink-0 items-end gap-2 border-t border-border/50 p-3">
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
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M1 1L11 11M11 1L1 11"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
