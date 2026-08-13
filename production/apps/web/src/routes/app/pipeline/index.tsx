import { createRoute } from "@tanstack/react-router";
import { PipelinePage } from "../../../pages/pipeline/PipelinePage.js";
import { appRoute } from "../shell.js";

/** doc 14 Fase 5 escopo 1 (D18) — Pipeline deixou de ser um apelido de `/app/opportunities`. */
export const pipelineRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/pipeline",
  component: PipelinePage,
});
