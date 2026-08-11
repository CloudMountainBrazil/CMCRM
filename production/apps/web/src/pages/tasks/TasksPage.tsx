import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  Select,
  SkeletonStack,
} from "design-system";
import { ApiError } from "../../api/client.js";
import { completeTask, listTasks, type TaskDto } from "../../api/tasks.js";
import { CreateTaskDialog } from "./CreateTaskDialog.js";
import {
  formatDueAt,
  isTaskOverdue,
  PRIORITY_LABEL,
  PRIORITY_VARIANT,
  relatedInfo,
  STATUS_LABEL,
  STATUS_VARIANT,
} from "./format.js";

const ALL_FILTER = "todos";

function taskCountLabel(count: number): string {
  return `${count} ${count === 1 ? "tarefa" : "tarefas"}`;
}

/**
 * Tarefas reais (Fase 4, doc 10 §3) — evolução do `TasksPage.tsx` do protótipo (Gate D):
 * mesma tabela/colunas/botão "Concluir", agora dado real via `GET /tasks` e
 * `PATCH /tasks/:id/complete` — nunca `statusOverride` local (o protótipo "concluía"
 * só no estado React, sem persistir; aqui persiste de verdade e reflete em Meu Dia via
 * polling, doc 10 §3 critério de validação).
 */
export function TasksPage() {
  const navigate = useNavigate();

  const [tasks, setTasks] = useState<TaskDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(ALL_FILTER);
  const [priorityFilter, setPriorityFilter] = useState(ALL_FILTER);
  const [generation, setGeneration] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listTasks().then((data) => {
      if (!cancelled) {
        setTasks(data);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  function refetch() {
    setLoading(true);
    setGeneration((g) => g + 1);
  }

  async function handleComplete(taskId: string) {
    try {
      const updated = await completeTask(taskId);
      setTasks((current) => current.map((task) => (task.id === taskId ? updated : task)));
      setFeedback("Tarefa concluída.");
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : "Não foi possível concluir a tarefa.");
    }
  }

  const filteredTasks = tasks.filter((task) => {
    const matchesSearch =
      searchQuery.trim().length === 0 ||
      task.title.toLowerCase().includes(searchQuery.trim().toLowerCase());
    const matchesStatus = statusFilter === ALL_FILTER || task.status === statusFilter;
    const matchesPriority = priorityFilter === ALL_FILTER || task.priority === priorityFilter;
    return matchesSearch && matchesStatus && matchesPriority;
  });

  const filtersActive =
    searchQuery.trim().length > 0 || statusFilter !== ALL_FILTER || priorityFilter !== ALL_FILTER;

  function clearFilters() {
    setSearchQuery("");
    setStatusFilter(ALL_FILTER);
    setPriorityFilter(ALL_FILTER);
  }

  const columns: ColumnDef<TaskDto>[] = [
    {
      id: "titulo",
      header: "Tarefa",
      accessorFn: (row) => row.title,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.title}</span>
          {row.original.description ? (
            <span className="text-[11px] text-text-muted">{row.original.description}</span>
          ) : null}
        </div>
      ),
    },
    {
      id: "relacionado",
      header: "Relacionado a",
      accessorFn: (row) => relatedInfo(row).label,
      cell: ({ row }) => {
        const related = relatedInfo(row.original);
        return related.to ? (
          <button
            type="button"
            className="text-left font-sans text-xs text-accent hover:underline"
            onClick={() => navigate({ to: related.to! })}
          >
            {related.label}
          </button>
        ) : (
          <span className="text-text-muted">{related.label}</span>
        );
      },
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.assigneeUserName ?? "—" },
    {
      id: "prioridade",
      header: "Prioridade",
      accessorFn: (row) => row.priority,
      cell: ({ row }) => (
        <Badge variant={PRIORITY_VARIANT[row.original.priority]}>
          {PRIORITY_LABEL[row.original.priority]}
        </Badge>
      ),
    },
    {
      id: "prazo",
      header: "Prazo",
      accessorFn: (row) => row.dueAt ?? "",
      cell: ({ row }) => (
        <span
          className={isTaskOverdue(row.original) ? "font-semibold text-danger" : "text-text-muted"}
        >
          {formatDueAt(row.original.dueAt)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => row.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) =>
        row.original.status !== "concluida" && row.original.status !== "cancelada" ? (
          <Button
            variant="ghost"
            className="h-7 px-2.5 text-xs"
            onClick={() => handleComplete(row.original.id)}
          >
            Concluir
          </Button>
        ) : null,
    },
  ];

  let tasksBody: ReactNode;
  if (loading) {
    tasksBody = (
      <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  } else if (filteredTasks.length === 0 && !filtersActive) {
    tasksBody = (
      <EmptyState
        title="Nenhuma tarefa cadastrada ainda"
        description="Crie a primeira tarefa vinculada a uma empresa, oportunidade ou pessoa."
      />
    );
  } else if (filteredTasks.length === 0) {
    tasksBody = (
      <EmptyState
        title="Nenhum resultado para os filtros aplicados"
        description="Ajuste os filtros ou limpe-os para ver todas as tarefas."
        action={
          <Button variant="secondary" onClick={clearFilters}>
            Limpar filtros
          </Button>
        }
      />
    );
  } else {
    tasksBody = (
      <DataTable
        columns={columns}
        data={filteredTasks}
        getRowId={(row) => row.id}
        pageSize={20}
        caption="Tarefas"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Tarefas</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading ? "Carregando…" : taskCountLabel(tasks.length)}
          </p>
        </div>
        <CreateTaskDialog
          onCreated={() => {
            refetch();
            setFeedback("Tarefa criada.");
          }}
        />
      </div>

      {feedback ? <p className="font-sans text-[12px] text-text-soft">{feedback}</p> : null}

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar tarefa…"
        searchLabel="Buscar tarefas"
      >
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

      {tasksBody}
    </div>
  );
}
