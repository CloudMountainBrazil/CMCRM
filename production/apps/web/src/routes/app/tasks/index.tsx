import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyTasksPage = lazyRouteComponent(
  () => import("../../../pages/tasks/TasksPage.js"),
  "TasksPage",
);

export const tasksListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  component: LazyTasksPage,
});
