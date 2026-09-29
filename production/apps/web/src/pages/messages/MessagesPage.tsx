import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, EmptyState, PAGE_FRAME, SkeletonStack } from "design-system";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { formatCount } from "../../shared/number.js";
import {
  listOpportunityMessageThreads,
  type OpportunityMessageThreadSummaryDto,
} from "../../api/opportunity-messaging.js";

/**
 * F5 (remoção da integração WhatsApp Cloud API) — "Mensagens" deixou de ser a bolha de chat
 * exclusiva de WhatsApp (`CommunicationsQueueView`, `channelFilter: "whatsapp"`) e virou a
 * INBOX AGREGADA da mensageria interna Comercial↔PreSales (thread por Oportunidade,
 * `opportunity-messaging`, `apps/api/src/modules/opportunity-messaging`): uma linha por
 * oportunidade com thread ativa, mais recente primeiro, com indicador de "aguardando sua
 * resposta" quando `awaitingComercialResponse`.
 *
 * Sem deep-link para a aba "Mensagens" da Oportunidade 360 — não há precedente de seleção de
 * aba por URL nas abas da Oportunidade 360 neste app (mesma decisão já tomada em
 * `PendingOpportunityMessagesList`, `TodayPage.tsx`). Cada linha leva direto para
 * `/app/opportunities/:id`; abrir a oportunidade já cobre o pedido.
 *
 * Item de nav gated por `requiresPresales` (`nav.ts`) — "Mensagens" passou a depender do
 * mesmo gate comercial de "Propostas" (`unlocked.proposals`/`unlocked.messages` espelhados em
 * `integration-catalog.service.ts`), já que não existe mais nenhuma integração própria para
 * "Mensagens" destravar.
 */
export function MessagesPage() {
  const navigate = useNavigate();
  const [threads, setThreads] = useState<OpportunityMessageThreadSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listOpportunityMessageThreads().then(
      (data) => {
        if (cancelled) return;
        setThreads(data);
        setLoading(false);
      },
      (erro: unknown) => {
        if (cancelled) return;
        setErroDeCarregamento(mensagemDeCarregamento(erro, "as mensagens"));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  function openThread(thread: OpportunityMessageThreadSummaryDto) {
    void navigate({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: thread.opportunityId },
    });
  }

  const columns: ColumnDef<OpportunityMessageThreadSummaryDto>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (thread) => thread.opportunityName,
      cell: ({ row }) => (
        <span className="font-semibold text-text">{row.original.opportunityName}</span>
      ),
    },
    {
      id: "ultimaMensagem",
      header: "Última mensagem",
      accessorFn: (thread) => thread.lastMessagePreview ?? "",
      cell: ({ getValue }) => (
        <span className="line-clamp-1 text-text-muted">{getValue<string>() || "—"}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (thread) => thread.awaitingComercialResponse,
      cell: ({ row }) =>
        row.original.awaitingComercialResponse ? (
          <Badge variant="warning">Aguardando sua resposta</Badge>
        ) : (
          <Badge variant="inactive">Respondida</Badge>
        ),
    },
    {
      id: "quando",
      header: "Quando",
      accessorFn: (thread) => thread.lastMessageAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">
          {row.original.lastMessageAt ? formatEventDateTime(row.original.lastMessageAt) : "—"}
        </span>
      ),
    },
  ];

  const contagem = threads.length;
  const rotuloDeContagem = contagem === 1 ? "conversa" : "conversas";

  usePageChrome({
    subtitle: loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`,
  });

  return (
    <div className={PAGE_FRAME}>
      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : threads.length === 0 ? (
        <EmptyState
          title="Nenhuma mensagem ainda"
          description="A fila fica vazia até a primeira mensagem real ser trocada com o Pré-vendas numa oportunidade."
        />
      ) : (
        <DataTable
          columns={columns}
          data={threads}
          getRowId={(thread) => thread.id}
          onRowClick={openThread}
          pageSize={20}
          caption="Mensagens"
        />
      )}
    </div>
  );
}
