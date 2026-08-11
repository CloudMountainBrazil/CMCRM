import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, SkeletonStack } from "design-system";
import { listMeetings, type MeetingDto } from "../../api/meetings.js";
import { CreateMeetingDialog } from "./CreateMeetingDialog.js";
import { MEETING_STATUS_LABEL, MEETING_STATUS_VARIANT, formatMeetingDateLabel } from "./format.js";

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
  const [meetings, setMeetings] = useState<MeetingDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listMeetings().then((data) => {
      if (!cancelled) {
        setMeetings(data);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  function handleCreated(meeting: MeetingDto) {
    setGeneration((g) => g + 1);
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
