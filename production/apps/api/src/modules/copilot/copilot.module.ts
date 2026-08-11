import { Module } from "@nestjs/common";
import { AiAgentsModule } from "../ai-agents/ai-agents.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CopilotController } from "./copilot.controller.js";
import { CopilotRateLimitGuard } from "./copilot-rate-limit.guard.js";
import { CopilotService } from "./copilot.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, AiAgentsModule, AiRunsModule],
  controllers: [CopilotController],
  providers: [CopilotService, CopilotRateLimitGuard],
  exports: [CopilotService],
})
export class CopilotModule {}
