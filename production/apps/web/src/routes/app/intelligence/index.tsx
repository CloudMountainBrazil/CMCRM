import { createRoute } from "@tanstack/react-router";
import { AiAnalysisPage } from "../../../pages/ai-analysis/AiAnalysisPage.js";
import { appRoute } from "../shell.js";

export const aiAnalysisRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/intelligence/ai-analysis",
  component: AiAnalysisPage,
});
