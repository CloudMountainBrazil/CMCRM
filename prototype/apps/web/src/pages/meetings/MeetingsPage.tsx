import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataTable, Dialog, SkeletonStack } from "design-system";
import type { Meeting } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { meetingRoute } from "../today/format";
import { briefingBadge, followUpBadge, formatMeetingDateLabel, postProcessingBadge } from "./format";
import { useMeetingsData } from "./useMeetingsData";

/**
 * Lista de Reuniões (Fase 10, doc 05 §5/§9.6/§13). Só a reunião com a Atlas
 * Engenharia tem rota própria de detalhe (`/app/meetings/atlas`, única
 * exigida pelo doc 05 §5 — mesmo padrão nomeado de Comunicações na Fase 7,
 * não a generalização de slug dinâmico de Empresas/Oportunidades, item 50
 * do doc 08): o wireframe de Antes/Depois da reunião é desenhado
 * especificamente em torno dela. As outras duas reuniões do dataset
 * (Porto Sul, já processada; forecast interno, sem briefing) aparecem só
 * na lista, com os estados reais refletidos nas colunas de badge — sem
 * dado genérico nem rota-stub por reunião.
 */
export function MeetingsPage() {
  const data = useMeetingsData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [draftOpenMeetingId, setDraftOpenMeetingId] = useState<string | null>(null);

  function companyName(companyId: string | undefined): string {
    return data.companies.find((company) => company.id === companyId)?.name ?? "Interna";
  }

  function opportunityName(opportunityId: string | undefined): string {
    return data.opportunities.find((opportunity) => opportunity.id === opportunityId)?.name ?? "—";
  }

  function openMeeting(meeting: Meeting) {
    const route = meetingRoute(meeting.id);
    if (route === "/app/meetings") {
      showToast(`"${meeting.title}" ainda não tem uma tela de briefing dedicada.`);
      return;
    }
    navigate({ to: route });
  }

  const columns: ColumnDef<Meeting>[] = [
    { accessorKey: "scheduledAt", header: "Data", cell: ({ row }) => formatMeetingDateLabel(row.original.scheduledAt) },
    {
      accessorKey: "title",
      header: "Título",
      // Reuniões externas seguem o padrão "Empresa — assunto" (só o assunto
      // aparece aqui; a empresa já tem coluna própria); reuniões internas
      // (sem empresa) mostram o título completo.
      cell: ({ row }) => {
        const meeting = row.original;
        const label = meeting.kind === "interna" ? meeting.title : (meeting.title.split(" — ")[1] ?? meeting.title);
        return <span className="font-medium text-text">{label}</span>;
      },
    },
    { id: "company", header: "Empresa", cell: ({ row }) => companyName(row.original.companyId) },
    { id: "opportunity", header: "Oportunidade", cell: ({ row }) => opportunityName(row.original.opportunityId) },
    { id: "attendees", header: "Participantes", cell: ({ row }) => row.original.attendeeNames.length },
    {
      id: "briefing",
      header: "Briefing",
      cell: ({ row }) => {
        const badge = briefingBadge(row.original);
        return badge.variant === "muted" ? <span className="text-text-muted">—</span> : <Badge variant={badge.variant}>{badge.label}</Badge>;
      },
    },
    {
      id: "postProcessing",
      header: "Pós-processamento",
      cell: ({ row }) => {
        const badge = postProcessingBadge(row.original);
        return badge.variant === "muted" ? <span className="text-text-muted">—</span> : <Badge variant={badge.variant}>{badge.label}</Badge>;
      },
    },
    {
      id: "followUp",
      header: "Follow-up",
      cell: ({ row }) => {
        const meeting = row.original;
        const badge = followUpBadge(meeting);
        if (badge.variant === "muted") return <span className="text-text-muted">—</span>;
        return (
          <Button
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={(event) => {
              event.stopPropagation();
              setDraftOpenMeetingId(meeting.id);
            }}
          >
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </Button>
        );
      },
    },
  ];

  const draftMeeting = data.meetings.find((meeting) => meeting.id === draftOpenMeetingId) ?? null;

  return (
    <div className="mx-auto max-w-[1100px] px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text">Reuniões</h1>
        <Button variant="primary" onClick={() => showToast("Criação manual de reunião fora do escopo do protótipo.")}>
          + Reunião
        </Button>
      </div>
      {data.loading ? (
        <SkeletonStack />
      ) : (
        <DataTable
          columns={columns}
          data={data.meetings}
          getRowId={(meeting) => meeting.id}
          onRowClick={openMeeting}
          caption="Lista de reuniões"
          emptyMessage="Nenhuma reunião neste cenário."
        />
      )}

      <Dialog
        trigger={<span />}
        open={draftMeeting !== null}
        onOpenChange={(open) => !open && setDraftOpenMeetingId(null)}
        title="Rascunho de follow-up enviado"
        description={draftMeeting ? `${draftMeeting.title} · ${companyName(draftMeeting.companyId)}` : undefined}
      >
        <p className="font-sans text-xs text-text">{draftMeeting?.followUpDraft ?? "Sem rascunho disponível."}</p>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => setDraftOpenMeetingId(null)}>
            Fechar
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
