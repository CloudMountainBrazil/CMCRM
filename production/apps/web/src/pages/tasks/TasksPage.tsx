import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  KpiCard,
  KpiRow,
  PAGE_FRAME,
  Select,
  SkeletonStack,
} from "./ui.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { ApiError } from "../../api/client.js";
import {
  bulkUpdateTasks,
  completeTask,
  getTaskScope,
  listTasks,
  updateTask,
  type BulkTaskAction,
  type TaskDto,
  type TaskPriority,
  type TaskScope,
} from "../../api/tasks.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { CreateTaskDialog } from "./CreateTaskDialog.js";
import { useAoCriarRegistro } from "../../shared/registroCriado.js";
import { EditTaskDialog } from "./EditTaskDialog.js";
import { RespostaAoClienteDialog } from "./RespostaAoClienteDialog.js";
import { Desempenho } from "./Desempenho.js";
import { VisaoDasTarefas } from "./VisaoDasTarefas.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import {
  formatDueAt,
  isTaskOverdue,
  PRIORITY_LABEL,
  PRIORITY_VARIANT,
  relatedInfo,
  STATUS_LABEL,
  STATUS_VARIANT,
} from "./format.js";

import { formatCount } from "../../shared/number.js";

const ALL_FILTER = "todos";

/**
 * U-CRMB-20 (QA F3, 09/11/2026, CMCRM-047): mesmos 3 recortes que `TasksService.describeScope`
 * devolve — o rótulo do KPI "Tarefas" dizia "na sua carteira" para todo mundo, inclusive
 * quando o recorte real era de equipe ou da organização inteira.
 */
const SCOPE_CAPTION: Record<TaskScope, string> = {
  organizacao: "da organização",
  equipe: "da sua equipe",
  carteira: "na sua carteira",
};

function taskCountLabel(count: number): string {
  return `${count} ${count === 1 ? "tarefa" : "tarefas"}`;
}

/**
 * Fase 0 do doc 19 — tela piloto dos padrões de composição.
 *
 * A faixa de KPI mede a carteira de tarefas a partir da lista **já carregada**: nenhuma
 * requisição nova, nenhum endpoint novo. É o que torna esta tela um piloto honesto do
 * `KpiCard` — se a anatomia única só funcionasse com dado desenhado sob medida, ela não
 * serviria para as 25 rotas.
 *
 * "Atrasadas" reusa `isTaskOverdue`, a mesma regra que já pinta o prazo de vermelho na tabela
 * — a faixa não pode discordar da linha que ela resume.
 */
function summarize(tasks: TaskDto[]) {
  const open = tasks.filter((task) =>
    ["aberta", "em-andamento", "aguardando"].includes(task.status),
  );
  return {
    total: tasks.length,
    open: open.length,
    overdue: open.filter((task) => isTaskOverdue(task)).length,
    done: tasks.filter((task) => task.status === "concluida").length,
  };
}

/** Quem chega de outra tela com a tarefa recém-criada vê a confirmação e ela aberta. */
function TarefaCriada({
  tarefas,
  id,
  onSalva,
}: {
  tarefas: TaskDto[];
  id: string | undefined;
  onSalva: (salva: TaskDto) => void;
}) {
  const tarefa = tarefas.find((t) => t.id === id);
  if (!tarefa) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-success bg-success-bg px-3.5 py-2.5 type-aux text-text"
    >
      <span className="min-w-0 flex-1 basis-60 break-words">
        Tarefa criada: <strong>{tarefa.title}</strong> · prazo {formatDueAt(tarefa.dueAt)}
      </span>
      <ComEscrita>
        <EditTaskDialog key={tarefa.id} tarefa={tarefa} abrirAoMontar onSalva={onSalva} />
      </ComEscrita>
    </div>
  );
}

/**
 * Tarefas reais (Fase 4, doc 10 §3) — evolução do `TasksPage.tsx` do protótipo (Gate D):
 * mesma tabela/colunas/botão "Concluir", agora dado real via `GET /tasks` e
 * `PATCH /tasks/:id/complete` — nunca `statusOverride` local (o protótipo "concluía"
 * só no estado React, sem persistir; aqui persiste de verdade e reflete em Meu Dia via
 * polling, doc 10 §3 critério de validação).
 */
export function TasksPage({ pedida }: { pedida?: string }) {
  const navigate = useNavigate();

  const [tasks, setTasks] = useState<TaskDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: leitura que falhou não vira lista vazia — ver `shared/mensagens.ts`. */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(ALL_FILTER);
  const [priorityFilter, setPriorityFilter] = useState(ALL_FILTER);
  const [generation, setGeneration] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Doc 14 Fase 7 — ações em massa (seleção múltipla real do `DataTable`).
  const [users, setUsers] = useState<UserDto[]>([]);
  const [selectedTasks, setSelectedTasks] = useState<TaskDto[]>([]);
  const [selectionEpoch, setSelectionEpoch] = useState(0);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [bulkPriority, setBulkPriority] = useState("");
  const [scope, setScope] = useState<TaskScope>("carteira");
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const archiveAction = useArchiveAction(updateTask);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  const escrita = useEscritaBloqueada();
  // CRM-AUD2: concluir, arquivar e ações em lote exigem `business.write`.
  const podeEscrever = usePodeEscrever();

  useEffect(() => {
    let cancelled = false;
    listTasks({ includeArchived: showArchived }).then(
      (data) => {
        if (cancelled) return;
        setTasks(data);
        setErroDeCarregamento(null);
        setLoading(false);
      },
      (erro: unknown) => {
        if (cancelled) return;
        setErroDeCarregamento(mensagemDeCarregamento(erro, "as tarefas"));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [generation, showArchived]);

  useEffect(() => {
    /* Falha aqui só esvazia o seletor de responsável; a lista de tarefas não depende dela. */
    listUsers().then(setUsers, () => setUsers([]));
  }, []);

  useEffect(() => {
    /* Falha aqui só mantém o rótulo padrão "na sua carteira" (o mais restritivo); a lista de tarefas não depende disto. */
    getTaskScope().then(
      (result) => setScope(result.scope),
      () => setScope("carteira"),
    );
  }, []);

  /**
   * `PATCH /tasks/bulk` (doc 14 Fase 7) — MESMA validação de escopo de `update()`/
   * `complete()` já roda no backend; `skipped` reporta os ids fora do escopo do viewer,
   * ignorados silenciosamente (nunca 403 — mesma filosofia de `findById`), então a UI conta
   * honestamente o que foi e o que não foi aplicado, nunca finge sucesso total.
   */
  async function handleBulkAction(
    action: BulkTaskAction,
    extra?: { assigneeUserId?: string; priority?: TaskPriority },
  ) {
    if (selectedTasks.length === 0) return;
    setBulkBusy(true);
    try {
      const result = await bulkUpdateTasks({
        ids: selectedTasks.map((task) => task.id),
        action,
        ...extra,
      });
      const skippedNote =
        result.skipped.length > 0
          ? ` ${result.skipped.length} fora do seu escopo ${result.skipped.length === 1 ? "foi ignorada" : "foram ignoradas"}.`
          : "";
      setFeedback(`${result.updated} tarefa(s) atualizada(s).${skippedNote}`);
      setSelectedTasks([]);
      setSelectionEpoch((epoch) => epoch + 1);
      setBulkAssignee("");
      setBulkPriority("");
      refetch();
    } catch (err) {
      setFeedback(
        err instanceof ApiError ? err.message : "Não foi possível aplicar a ação em massa.",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  function refetch() {
    setLoading(true);
    setGeneration((g) => g + 1);
  }
  useAoCriarRegistro("tarefa", refetch);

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

  const summary = summarize(tasks);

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
        <div className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2 font-semibold text-text">
            {row.original.title}
            <ArchivedBadge archivedAt={row.original.archivedAt} />
          </span>
          {row.original.description ? (
            <span className="type-aux text-text-muted">{row.original.description}</span>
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
            className="-my-1 inline-block py-1 text-left font-sans text-xs text-accent hover:underline"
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
      cell: ({ row }) => {
        const task = row.original;
        return (
          <ComEscrita>
            <div className="flex items-center gap-1.5">
              {task.status !== "concluida" && task.status !== "cancelada" ? (
                <Button
                  variant="ghost"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={escrita.desabilitado}
                  title={escrita.dica}
                  onClick={() => handleComplete(task.id)}
                >
                  Concluir
                </Button>
              ) : null}
              <RespostaAoClienteDialog
                tarefa={task}
                desabilitado={escrita.desabilitado}
                dica={escrita.dica}
                onSalva={(salva) => {
                  setTasks((atual) => atual.map((t) => (t.id === salva.id ? salva : t)));
                  setFeedback("Resposta ao cliente registrada.");
                }}
              />
              {/* CRM-L5: editar título e descrição (mesma permissão de concluir e arquivar). */}
              {!task.archivedAt ? (
                <EditTaskDialog
                  tarefa={task}
                  desabilitado={escrita.desabilitado}
                  dica={escrita.dica}
                  onSalva={(salva) => {
                    setTasks((atual) => atual.map((t) => (t.id === salva.id ? salva : t)));
                    setFeedback("Tarefa atualizada.");
                  }}
                />
              ) : null}
              {/* D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */}
              {task.archivedAt ? (
                isOrgAdmin ? (
                  <Button
                    variant="ghost"
                    className="px-2.5 py-1 type-button-sm"
                    disabled={escrita.desabilitado}
                    title={escrita.dica}
                    onClick={() => archiveAction.request(task.id, task.title, "unarchive")}
                  >
                    Desarquivar
                  </Button>
                ) : null
              ) : (
                <Button
                  variant="ghost"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={escrita.desabilitado}
                  title={escrita.dica}
                  onClick={() => archiveAction.request(task.id, task.title, "archive")}
                >
                  Arquivar
                </Button>
              )}
            </div>
          </ComEscrita>
        );
      },
    },
  ];

  let tasksBody: ReactNode;
  if (erroDeCarregamento) {
    tasksBody = <InlineError message={erroDeCarregamento} variant="banner" />;
  } else if (loading) {
    tasksBody = (
      <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  } else if (filteredTasks.length === 0 && !filtersActive) {
    /**
     * Fase 0 do doc 19: estado vazio **sempre com ação**. A frase solta informava o usuário e
     * o deixava parado; a ação é o que o tira do lugar. Reaproveita o MESMO
     * `CreateTaskDialog` do cabeçalho — só o elemento que abre muda, via `trigger`.
     */
    tasksBody = (
      <EmptyState
        title="Nenhuma tarefa cadastrada ainda"
        description="Crie a primeira tarefa vinculada a uma empresa, oportunidade ou pessoa."
        action={
          <CreateTaskDialog
            onCreated={() => {
              refetch();
              setFeedback("Tarefa criada.");
            }}
            trigger={<Button type="button">Criar primeira tarefa</Button>}
          />
        }
      />
    );
  } else if (filteredTasks.length === 0) {
    tasksBody = (
      <EmptyState
        title="Nenhum resultado para os filtros aplicados"
        description="Ajuste os filtros ou limpe-os para ver todos os registros."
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
        key={selectionEpoch}
        columns={columns}
        data={filteredTasks}
        getRowId={(row) => row.id}
        pageSize={20}
        caption="Tarefas"
        selectable={podeEscrever}
        onSelectionChange={setSelectedTasks}
      />
    );
  }

  usePageChrome({
    subtitle: loading ? "Carregando…" : taskCountLabel(tasks.length),
    actions: (
      <CreateTaskDialog
        onCreated={() => {
          refetch();
          setFeedback("Tarefa criada.");
        }}
      />
    ),
  });

  return (
    <div className={PAGE_FRAME}>
      {feedback ? <p className="font-sans type-aux text-text-soft">{feedback}</p> : null}
      <TarefaCriada
        tarefas={tasks}
        id={pedida}
        onSalva={(salva) => {
          setTasks((atual) => atual.map((t) => (t.id === salva.id ? salva : t)));
          setFeedback("Tarefa atualizada.");
        }}
      />

      <VisaoDasTarefas
        desempenho={<Desempenho usuarios={users} recorte={scope} geracao={generation} />}
        lista={
          <>
            {loading ? null : (
              <KpiRow columns={4}>
                <KpiCard
                  label="Total"
                  value={formatCount(summary.total)}
                  caption={SCOPE_CAPTION[scope]}
                />
                <KpiCard
                  label="Em aberto"
                  value={formatCount(summary.open)}
                  scale={`de ${formatCount(summary.total)}`}
                  caption="aberta, em andamento ou aguardando"
                />
                <KpiCard
                  label="Atrasadas"
                  value={formatCount(summary.overdue)}
                  scale={`de ${formatCount(summary.open)}`}
                  delta={
                    summary.overdue > 0
                      ? { text: "prazo vencido", trend: "negativo" }
                      : { text: "nenhuma vencida", trend: "positivo" }
                  }
                  caption="entre as que estão em aberto"
                />
                <KpiCard
                  label="Concluídas"
                  value={formatCount(summary.done)}
                  caption="no período carregado"
                />
              </KpiRow>
            )}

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
              <ArchiveFilterToggle
                checked={showArchived}
                onChange={setShowArchived}
                id="mostrar-arquivados-tarefas"
              />
              {filtersActive ? (
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
                  onClick={clearFilters}
                >
                  Limpar filtros
                </Button>
              ) : null}
            </FilterBar>

            {selectedTasks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-accent bg-mist px-3.5 py-2.5">
                <span className="font-sans text-xs font-semibold text-text">
                  {selectedTasks.length}{" "}
                  {selectedTasks.length === 1 ? "selecionada" : "selecionadas"}
                </span>
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction("complete")}
                >
                  Concluir selecionadas
                </Button>
                <Select
                  aria-label="Reatribuir responsável em massa"
                  value={bulkAssignee}
                  onValueChange={setBulkAssignee}
                  options={[
                    { value: "", label: "Reatribuir para…" },
                    ...users.map((u) => ({ value: u.id, label: u.name })),
                  ]}
                  className="h-8 w-48"
                />
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={bulkBusy || !bulkAssignee}
                  onClick={() => handleBulkAction("reassign", { assigneeUserId: bulkAssignee })}
                >
                  Aplicar
                </Button>
                <Select
                  aria-label="Mudar prioridade em massa"
                  value={bulkPriority}
                  onValueChange={setBulkPriority}
                  options={[
                    { value: "", label: "Mudar prioridade…" },
                    ...Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label })),
                  ]}
                  className="h-8 w-48"
                />
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={bulkBusy || !bulkPriority}
                  onClick={() =>
                    handleBulkAction("set-priority", { priority: bulkPriority as TaskPriority })
                  }
                >
                  Aplicar
                </Button>
                <Button
                  variant="ghost"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={bulkBusy}
                  onClick={() => {
                    setSelectedTasks([]);
                    setSelectionEpoch((epoch) => epoch + 1);
                  }}
                >
                  Limpar seleção
                </Button>
              </div>
            ) : null}

            {tasksBody}
          </>
        }
      />
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}
