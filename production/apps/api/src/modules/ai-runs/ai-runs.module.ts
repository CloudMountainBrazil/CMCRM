import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AiRunsController } from "./ai-runs.controller.js";
import { AiRunsService } from "./ai-runs.service.js";

/** Dono de `ai_runs` (doc 10 §2 item 3, Fase 10). Não importa `ai-agents` nem `approvals` — só escreve/lê a própria tabela. */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AiRunsController],
  providers: [AiRunsService],
  exports: [AiRunsService],
})
export class AiRunsModule {}
