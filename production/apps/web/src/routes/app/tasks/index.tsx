import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyTasksPage = lazyRouteComponent(
  () => import("../../../pages/tasks/TasksPage.js"),
  "TasksPage",
);

export const tasksListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  validateSearch: (search: Record<string, unknown>): { tarefa?: string } =>
    typeof search.tarefa === "string" ? { tarefa: search.tarefa } : {},
  component: function TarefasDaRota() {
    return <LazyTasksPage pedida={tasksListRoute.useSearch().tarefa} />;
  },
});
