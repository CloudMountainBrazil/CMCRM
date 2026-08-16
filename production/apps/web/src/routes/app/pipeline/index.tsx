import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyPipelinePage = lazyRouteComponent(
  () => import("../../../pages/pipeline/PipelinePage.js"),
  "PipelinePage",
);

/** doc 14 Fase 5 escopo 1 (D18) — Pipeline deixou de ser um apelido de `/app/opportunities`. */
export const pipelineRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/pipeline",
  component: LazyPipelinePage,
});
