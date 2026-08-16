import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, SkeletonStack } from "design-system";
import { listMeetings, type MeetingDto } from "../../api/meetings.js";
import { CreateMeetingDialog } from "./CreateMeetingDialog.js";
import { MEETING_STATUS_LABEL, MEETING_STATUS_VARIANT, formatMeetingDateLabel } from "./format.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

/**
 * Reuniões (Fase 6, doc 10 §3) — evolução real de `MeetingsPage.tsx` do protótipo: mesma
 * tabela, agora dado real via `GET /meetings`. O protótipo tinha uma pipeline elaborada de
 * ações propostas por IA com aprovação (`proposedActions`) e rascunho de follow-up
 * (`followUpDraft`) — território do `ai-agents` (Fase 10, doc 10 §3), fora do escopo desta
 * fase (que entrega "transcrição + briefing", não sugestão de ação com fluxo de aprovação);
 * não fabricado aqui, mesma disciplina de "vazio real" já usada nas Fases 2-5 (doc 10 §2
 * item 9) — a coluna dessas colunas do protótipo foi substituída por "Status" real.
 */
export function MeetingsPage() {
  const navigate = useNavigate();
  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar".
   */
  const meetingsQuery = useAsyncData<MeetingDto[]>(listMeetings, []);
  const meetings = meetingsQuery.data ?? [];
  const loading = meetingsQuery.loading;

  function handleCreated(meeting: MeetingDto) {
    meetingsQuery.refetch();
    void navigate({ to: `/app/meetings/${meeting.id}` });
  }

  const columns: ColumnDef<MeetingDto>[] = [
    {
      accessorKey: "scheduledAt",
      header: "Data",
      cell: ({ row }) => formatMeetingDateLabel(row.original.scheduledAt),
    },
    {
      accessorKey: "title",
      header: "Título",
      cell: ({ row }) => <span className="font-medium text-text">{row.original.title}</span>,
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
  ];

  return (
    <div className="px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text">Reuniões</h1>
        <CreateMeetingDialog onCreated={handleCreated} />
      </div>
      {loading ? (
        <SkeletonStack />
      ) : (
        <DataTable
          columns={columns}
          data={meetings}
          getRowId={(meeting) => meeting.id}
          onRowClick={(meeting) => navigate({ to: `/app/meetings/${meeting.id}` })}
          caption="Lista de reuniões"
          emptyMessage="Nenhuma reunião cadastrada ainda."
        />
      )}
    </div>
  );
}
