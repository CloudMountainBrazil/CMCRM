import { Module } from "@nestjs/common";
import { AiAgentsModule } from "../ai-agents/ai-agents.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AiAnalysisController } from "./ai-analysis.controller.js";
import { AiAnalysisService } from "./ai-analysis.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, AiAgentsModule, AiRunsModule],
  controllers: [AiAnalysisController],
  providers: [AiAnalysisService],
  exports: [AiAnalysisService],
})
export class AiAnalysisModule {}
