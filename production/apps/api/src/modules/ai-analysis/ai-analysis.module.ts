import { Module } from "@nestjs/common";
import { AiAgentsModule } from "../ai-agents/ai-agents.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AiAnalysisController } from "./ai-analysis.controller.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { AiAnalysisService } from "./ai-analysis.service.js";
import { AiAnalysisThreadsService } from "./ai-analysis-threads.service.js";
import { AiAnalysisSchedulesService } from "./ai-analysis-schedules.service.js";
import { AnalysisSuggestionsService } from "./analysis-suggestions.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, AiAgentsModule, AiRunsModule],
  controllers: [AiAnalysisController],
  providers: [
    HeavyQuotaService,
    AiAnalysisService,
    AiAnalysisThreadsService,
    AiAnalysisSchedulesService,
    AnalysisSuggestionsService,
  ],
  exports: [AiAnalysisService, AiAnalysisSchedulesService],
})
export class AiAnalysisModule {}
