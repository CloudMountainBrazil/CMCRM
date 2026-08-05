import { createRoute } from "@tanstack/react-router";
import { TasksPage } from "../../../pages/tasks/TasksPage.js";
import { appRoute } from "../shell.js";

export const tasksListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  component: TasksPage,
});
