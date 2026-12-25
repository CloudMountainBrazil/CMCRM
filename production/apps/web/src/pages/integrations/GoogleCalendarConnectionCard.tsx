import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { AvisoSemAplicativo } from "../../shared/AvisoSemAplicativo.js";
import type { ReactNode } from "react";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, SectionCard, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import type { CalendarConnectionSummaryDto } from "../../api/calendar-connections.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

function statusBadge(status: CalendarConnectionSummaryDto["status"]): {
  label: string;
  variant: "success" | "inactive" | "danger" | "warning";
} {
  switch (status) {
    case "conectado":
      return { label: "Conectado", variant: "success" };
    case "conectando":
      return { label: "Conectando…", variant: "warning" };
    case "erro":
      return { label: "Erro", variant: "danger" };
    default:
      return { label: "Desconectado", variant: "inactive" };
  }
}

/**
 * Fase 11.2 (doc 12): "Google Calendar" standalone (Fase 11.1) — terceiro provider de
 * calendário para quem não tem Google Workspace nem Microsoft 365. Fluxo OAuth por redirect
 * (sem formulário, mesmo padrão do card "Google Workspace" em `AdminIntegrationsPage.tsx`) —
 * diferente do `CustomEmailConnectionCard` (IMAP/SMTP), que precisa de um diálogo com
 * host/porta/credencial porque não existe handshake de consentimento ali.
 */
/**
 * Fase 8 do doc 19: os dois estados que antecedem o cartão saem do corpo do componente.
 *
 * A ordem é o conteúdo desta função: **erro antes de esqueleto**. `connection` só fica null
 * para sempre quando a leitura falhou, então o gate de carregamento sozinho prendia o cartão
 * girando exatamente no caso em que havia algo a dizer. Extrair também paga o custo de lint —
 * juntar os dois `if` no componente empurrava a complexidade cognitiva de 15 para 16, e no
 * pacote `web` essa regra é erro.
 */
function esqueletoOuFalhaDoCartao(carregando: boolean, erro: Error | null): ReactNode | null {
  if (erro) {
    return (
      <SectionCard>
        <InlineError
          message={mensagemDeCarregamento(erro, "a conexão de calendário")}
          variant="banner"
        />
      </SectionCard>
    );
  }
  if (carregando) {
    return (
      <SectionCard>
        <SkeletonStack widths={["40%", "60%"]} />
      </SectionCard>
    );
  }
  return null;
}

export function GoogleCalendarConnectionCard({
  title,
  description,
  getConnection,
  connect,
  disconnect,
  banner,
}: {
  title: string;
  description: string;
  getConnection: () => Promise<CalendarConnectionSummaryDto>;
  connect: () => Promise<{ authUrl: string }>;
  disconnect: () => Promise<CalendarConnectionSummaryDto>;
  /** Vem do redirect de callback OAuth (mensagem de sucesso/erro), controlado por quem usa o card. */
  banner?: { tone: "success" | "danger"; text: string } | null;
}) {
  const { pedir, dialogo } = useConfirmacao();
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect(refetch, [])` para `useAsyncData` —
   * mesmo caso de `CustomEmailConnectionCard.tsx`.
   */
  const connectionQuery = useAsyncData<CalendarConnectionSummaryDto>(getConnection, []);
  const connection = connectionQuery.data;
  const loading = connectionQuery.loading;
  const refetch = connectionQuery.refetch;

  async function handleConnect() {
    setConnecting(true);
    setError(null);
    try {
      const { authUrl } = await connect();
      window.location.href = authUrl;
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível iniciar a conexão com o Google Calendar.",
      );
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await disconnect();
      refetch();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível desconectar o Google Calendar.",
      );
    } finally {
      setDisconnecting(false);
    }
  }

  /*
   * Fase 8 do doc 19: erro antes do esqueleto. `connection` só fica null para sempre quando a
   * leitura falhou — e era esse o caso em que o gate de baixo prendia o cartão girando.
   */
  const estadoInicial = esqueletoOuFalhaDoCartao(loading || !connection, connectionQuery.error);
  /*
   * `|| !connection` é redundante em execução (a função já devolveu um nó nesse caso) e
   * necessário para o TypeScript: o narrowing de `connection` se perde quando a condição
   * mora dentro de outra função.
   */
  if (estadoInicial || !connection) return estadoInicial;

  const badge = statusBadge(connection.status);

  return (
    <SectionCard bodyClassName="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="type-card-title text-text">{title}</span>
          <span className="font-sans type-aux text-text-muted">{description}</span>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      {connection.accountEmail ? (
        <p className="font-sans type-aux text-text-muted">Conta: {connection.accountEmail}</p>
      ) : null}

      {banner ? (
        <p
          className={`break-words font-sans type-aux ${banner.tone === "success" ? "text-success" : "text-danger"}`}
        >
          {banner.text}
        </p>
      ) : null}
      {error ? <InlineError message={error} className="break-words type-aux" /> : null}
      {connection.errorMessage ? (
        <InlineError message={connection.errorMessage} className="break-words type-aux" />
      ) : null}

      <AvisoSemAplicativo fornecedor="Google" connection={connection} />

      <div className="flex justify-end gap-2 pt-1">
        {connection.status === "conectado" ? (
          <Button
            variant="secondary"
            disabled={disconnecting}
            onClick={() =>
              pedir({
                titulo: "Desconectar o Google",
                texto:
                  "A sincronização para e a autorização guardada é apagada. Para voltar, é preciso conectar de novo. O que já foi trazido continua.",
                rotulo: "Desconectar",
                acao: () => handleDisconnect(),
              })
            }
          >
            {disconnecting ? "Desconectando…" : "Desconectar"}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={connecting || connection.appConfigured === false}
            onClick={handleConnect}
          >
            {connecting
              ? "Conectando…"
              : connection.status === "erro"
                ? "Tentar novamente"
                : "Conectar"}
          </Button>
        )}
      </div>
      {dialogo}
    </SectionCard>
  );
}
