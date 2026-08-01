import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, Button, DataTable, EmptyState, FilterBar, Select } from "design-system";
import { getActiveScenarioId, type Task, type TaskPriority, type TaskStatus } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { companyRoute, meetingRoute, opportunityRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const ALL_FILTER = "todos";

const PRIORITY_VARIANT: Record<TaskPriority, BadgeVariant> = { alta: "danger", media: "warning", baixa: "inactive" };
const PRIORITY_LABEL: Record<TaskPriority, string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

const STATUS_VARIANT: Record<TaskStatus, BadgeVariant> = {
  aberta: "warning",
  "em-andamento": "warning",
  aguardando: "inactive",
  concluida: "success",
  cancelada: "inactive",
};
const STATUS_LABEL: Record<TaskStatus, string> = {
  aberta: "Aberta",
  "em-andamento": "Em andamento",
  aguardando: "Aguardando",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

/*
 * Mesma data de referência de `TodayPage.TODAY_START` (início do dia
 * 28/07/2026, não um horário do meio do dia) — usar um horário tardio
 * classificaria erroneamente tarefas com `dueAt` no fim da tarde de hoje
 * como atrasadas, divergindo das 3 atrasadas reais validadas em
 * `fixtures.test.ts`.
 */
const REFERENCE_NOW = new Date("2026-07-28T00:00:00.000Z");

function isOverdue(task: Task, status: TaskStatus): boolean {
  return status !== "concluida" && status !== "cancelada" && new Date(task.dueAt) < REFERENCE_NOW;
}

function formatDueAt(dueAt: string): string {
  return new Date(dueAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

interface TaskRow {
  task: Task;
  status: TaskStatus;
  relatedLabel: string;
  relatedTo: string | undefined;
  assigneeName: string;
}

/**
 * Tarefas standalone (Fase 13, doc 05 §5, doc 08 item 68): as mesmas 9
 * tarefas reais já usadas dentro do painel de Meu Dia (Fase 6) ganham aqui
 * uma lista completa com filtros — mesmo padrão de "concluir localmente"
 * (`taskStatusOverride`) de `TodayPage.completeTask`, sem persistir entre
 * páginas (cada tela mantém seu próprio estado efêmero, mesma disciplina
 * já usada em toda a Fase 6-12).
 */
export function TasksPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(ALL_FILTER);
  const [priorityFilter, setPriorityFilter] = useState(ALL_FILTER);
  const [statusOverride, setStatusOverride] = useState<Record<string, TaskStatus>>({});

  const activeScenarioId = getActiveScenarioId();
  const [stateScenarioId, setStateScenarioId] = useState(activeScenarioId);
  if (stateScenarioId !== activeScenarioId) {
    setStateScenarioId(activeScenarioId);
    setStatusOverride({});
  }

  function completeTask(taskId: string) {
    setStatusOverride((current) => ({ ...current, [taskId]: "concluida" }));
    showToast("Tarefa concluída.");
  }

  function relatedInfo(task: Task): { label: string; to: string | undefined } {
    if (task.relatedMeetingId) {
      const route = meetingRoute(task.relatedMeetingId);
      return { label: "Reunião", to: route !== "/app/meetings" ? route : undefined };
    }
    if (task.relatedOpportunityId) {
      const opportunity = data.opportunities.find((candidate) => candidate.id === task.relatedOpportunityId);
      return { label: opportunity?.name ?? "Oportunidade", to: opportunityRoute(task.relatedOpportunityId) };
    }
    if (task.relatedCompanyId) {
      const company = data.companies.find((candidate) => candidate.id === task.relatedCompanyId);
      return { label: company?.name ?? "Empresa", to: companyRoute(task.relatedCompanyId) };
    }
    return { label: "—", to: undefined };
  }

  const rows: TaskRow[] = data.tasks.map((task) => {
    const related = relatedInfo(task);
    return {
      task,
      status: statusOverride[task.id] ?? task.status,
      relatedLabel: related.label,
      relatedTo: related.to,
      assigneeName: data.users.find((user) => user.id === task.assigneeUserId)?.name ?? "—",
    };
  });

  const filteredRows = rows.filter((row) => {
    const matchesSearch = searchQuery.trim().length === 0 || row.task.title.toLowerCase().includes(searchQuery.trim().toLowerCase());
    const matchesStatus = statusFilter === ALL_FILTER || row.status === statusFilter;
    const matchesPriority = priorityFilter === ALL_FILTER || row.task.priority === priorityFilter;
    return matchesSearch && matchesStatus && matchesPriority;
  });

  const filtersActive = searchQuery.trim().length > 0 || statusFilter !== ALL_FILTER || priorityFilter !== ALL_FILTER;

  function clearFilters() {
    setSearchQuery("");
    setStatusFilter(ALL_FILTER);
    setPriorityFilter(ALL_FILTER);
  }

  const columns: ColumnDef<TaskRow>[] = [
    {
      id: "titulo",
      header: "Tarefa",
      accessorFn: (row) => row.task.title,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.task.title}</span>
          {row.original.task.description ? <span className="text-[11px] text-text-muted">{row.original.task.description}</span> : null}
        </div>
      ),
    },
    {
      id: "relacionado",
      header: "Relacionado a",
      accessorFn: (row) => row.relatedLabel,
      cell: ({ row }) =>
        row.original.relatedTo ? (
          <button
            type="button"
            className="text-left font-sans text-xs text-accent hover:underline"
            onClick={() => navigate({ to: row.original.relatedTo! })}
          >
            {row.original.relatedLabel}
          </button>
        ) : (
          <span className="text-text-muted">{row.original.relatedLabel}</span>
        ),
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.assigneeName },
    {
      id: "prioridade",
      header: "Prioridade",
      accessorFn: (row) => row.task.priority,
      cell: ({ row }) => <Badge variant={PRIORITY_VARIANT[row.original.task.priority]}>{PRIORITY_LABEL[row.original.task.priority]}</Badge>,
    },
    {
      id: "prazo",
      header: "Prazo",
      accessorFn: (row) => row.task.dueAt,
      cell: ({ row }) => (
        <span className={isOverdue(row.original.task, row.original.status) ? "font-semibold text-danger" : "text-text-muted"}>
          {formatDueAt(row.original.task.dueAt)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => row.status,
      cell: ({ row }) => <Badge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) =>
        row.original.status !== "concluida" && row.original.status !== "cancelada" ? (
          <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={() => completeTask(row.original.task.id)}>
            Concluir
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Tarefas</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${rows.length} ${rows.length === 1 ? "tarefa" : "tarefas"}`}
        </p>
      </div>

      <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar tarefa…" searchLabel="Buscar tarefas">
        <Select
          aria-label="Filtrar por status"
          value={statusFilter}
          onValueChange={setStatusFilter}
          options={[
            { value: ALL_FILTER, label: "Status: todos" },
            ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
          ]}
          className="w-44"
        />
        <Select
          aria-label="Filtrar por prioridade"
          value={priorityFilter}
          onValueChange={setPriorityFilter}
          options={[
            { value: ALL_FILTER, label: "Prioridade: todas" },
            ...Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label })),
          ]}
          className="w-44"
        />
        {filtersActive ? (
          <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
            Limpar filtros
          </Button>
        ) : null}
      </FilterBar>

      {filteredRows.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste os filtros ou limpe-os para ver todas as tarefas."
          action={
            <Button variant="secondary" onClick={clearFilters}>
              Limpar filtros
            </Button>
          }
        />
      ) : (
        <DataTable columns={columns} data={filteredRows} getRowId={(row) => row.task.id} pageSize={20} caption="Tarefas" />
      )}
    </div>
  );
}
