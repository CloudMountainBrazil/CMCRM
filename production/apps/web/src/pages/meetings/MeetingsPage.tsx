import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useState } from "react";
import { Badge, DataTable, EmptyState, PAGE_FRAME, SkeletonStack } from "./ui.js";
import { listMeetings, updateMeeting, type MeetingDto } from "../../api/meetings.js";
import { CreateMeetingDialog } from "./CreateMeetingDialog.js";
import { MEETING_STATUS_LABEL, MEETING_STATUS_VARIANT, formatMeetingDateLabel } from "./format.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatCount } from "../../shared/number.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";

/**
 * Reuniões (Fase 6, doc 10 §3) — evolução real de `MeetingsPage.tsx` do protótipo: mesma
 * tabela, agora dado real via `GET /meetings`. O protótipo tinha uma pipeline elaborada de
 * ações propostas por IA com aprovação (`proposedActions`) e rascunho de follow-up
 * (`followUpDraft`) — território do `ai-agents` (Fase 10, doc 10 §3), fora do escopo desta
 * fase (que entrega "transcrição + briefing", não sugestão de ação com fluxo de aprovação);
 * não fabricado aqui, mesma disciplina de "vazio real" já usada nas Fases 2-5 (doc 10 §2
 * item 9) — a coluna dessas colunas do protótipo foi substituída por "Status" real.
 *
 * **doc 19 Fase 6 (leva 1 — listas)**: era a lista mais divergente das quatro. A moldura
 * era `px-6 py-8` **sem** a pilha (`flex flex-col gap-3.5`), então o espaçamento entre
 * cabeçalho e tabela vinha de um `mb-6` avulso — 24px onde as outras listas usam 14px; o
 * cabeçalho alinhava por `items-center` (as outras por `items-start`, que é o que mantém o
 * botão no topo quando o subtítulo quebra em duas linhas); e não havia subtítulo nenhum,
 * então esta era a única lista do sistema que não dizia quantos registros mostrava. O
 * vazio também era o `emptyMessage` do `DataTable` — uma frase, sem saída: quem chegava
 * aqui sem reunião nenhuma não tinha o que clicar.
 */
export function MeetingsPage() {
  const navigate = useNavigate();
  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar".
   */
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const meetingsQuery = useAsyncData<MeetingDto[]>(
    () => listMeetings({ includeArchived: showArchived }),
    [showArchived],
  );
  const meetings = meetingsQuery.data ?? [];
  const loading = meetingsQuery.loading;
  const archiveAction = useArchiveAction(updateMeeting);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: arquivar exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();

  function handleCreated(meeting: MeetingDto) {
    meetingsQuery.refetch();
    void navigate({ to: `/app/meetings/${meeting.id}` });
  }

  const columns: ColumnDef<MeetingDto>[] = [
    {
      accessorKey: "scheduledAt",
      header: "Data",
      /* Data e hora são metadado (doc VOCABULARIO §F) — mono, sem o resto da linha. */
      cell: ({ row }) => (
        <span className="font-mono">{formatMeetingDateLabel(row.original.scheduledAt)}</span>
      ),
    },
    {
      accessorKey: "title",
      header: "Título",
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-medium text-text">
          {row.original.title}
          <ArchivedBadge archivedAt={row.original.archivedAt} />
        </span>
      ),
    },
    { id: "company", header: "Empresa", cell: ({ row }) => row.original.companyName ?? "Interna" },
    {
      id: "opportunity",
      header: "Oportunidade",
      cell: ({ row }) => row.original.opportunityName ?? "—",
    },
    {
      id: "attendees",
      header: "Participantes",
      cell: ({ row }) => row.original.attendeeNames.length,
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={MEETING_STATUS_VARIANT[row.original.status]}>
          {MEETING_STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "",
      cell: ({ row }) => {
        const meeting = row.original;
        if (meeting.archivedAt) {
          if (!isOrgAdmin) return null;
          return (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(meeting.id, meeting.title, "unarchive");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
            >
              Desarquivar
            </button>
          );
        }
        if (!podeEscrever) return <span className="text-text-muted">—</span>;
        return (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              archiveAction.request(meeting.id, meeting.title, "archive");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
          >
            Arquivar
          </button>
        );
      },
    },
  ];

  const contagem = meetings.length;
  const rotuloDeContagem = contagem === 1 ? "reunião" : "reuniões";

  usePageChrome({
    subtitle: loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`,
    actions: <CreateMeetingDialog onCreated={handleCreated} />,
  });

  return (
    <div className={PAGE_FRAME}>
      <div className="flex flex-wrap items-center gap-2">
        <ArchiveFilterToggle
          checked={showArchived}
          onChange={setShowArchived}
          id="mostrar-arquivados-reunioes"
        />
      </div>
      {loading ? (
        <SkeletonStack />
      ) : meetingsQuery.error ? (
        <InlineError
          message={mensagemDeCarregamento(meetingsQuery.error, "as reuniões")}
          variant="banner"
        />
      ) : meetings.length === 0 ? (
        /**
         * doc 19 Fase 6: estado vazio **sempre com ação** — reaproveita o mesmo
         * `CreateMeetingDialog` do cabeçalho, só com outro rótulo no gatilho, como a Fase 0
         * fez em Tarefas e Pessoas.
         */
        <EmptyState
          title="Nenhuma reunião cadastrada ainda"
          description="Agende a primeira reunião ou conecte um calendário em Minha conta para que elas apareçam aqui."
          action={
            <CreateMeetingDialog
              onCreated={handleCreated}
              triggerLabel="Agendar primeira reunião"
            />
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={meetings}
          getRowId={(meeting) => meeting.id}
          onRowClick={(meeting) => navigate({ to: `/app/meetings/${meeting.id}` })}
          caption="Lista de reuniões"
        />
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => meetingsQuery.refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}
