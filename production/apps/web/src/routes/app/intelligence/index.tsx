import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyAiAnalysisPage = lazyRouteComponent(
  () => import("../../../pages/ai-analysis/AiAnalysisPage.js"),
  "AiAnalysisPage",
);

export const aiAnalysisRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/intelligence/ai-analysis",
  component: LazyAiAnalysisPage,
});
