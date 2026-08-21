import { Module } from "@nestjs/common";
import { AiActionExecutionModule } from "../ai-action-execution/ai-action-execution.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AiAutonomyController } from "./ai-autonomy.controller.js";
import { AiAutonomyService } from "./ai-autonomy.service.js";
import { AiAutomaticActionService } from "./automatic-action.service.js";
import { WorkerSecretGuard } from "./worker-secret.guard.js";

/**
 * Fase 0 do doc 20 — dono da medição de aceitação, da auditoria de elegibilidade do desfazer,
 * do mecanismo de promoção (D03) e do contrato de ação automática.
 *
 * Módulo próprio, e não mais um pedaço de `ai-agents`, por dois motivos concretos: ele depende
 * de `tasks`/`opportunities` para o efeito real do caminho automático (dependências que
 * `ai-agents` não tem por design), e a regra de módulo do produto — `approvals` nunca importa
 * `ai-agents` de volta — vale igual aqui: este módulo LÊ `approval_items` pelo banco, sob RLS,
 * e nunca importa `ApprovalsModule`.
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    AiRunsModule,
    TasksModule,
    OpportunitiesModule,
    // Fase 1 do doc 20 — o contrato de ação automática deixou de reimplementar o efeito e
    // passou a chamar o mesmo executor do caminho de aprovação.
    AiActionExecutionModule,
  ],
  controllers: [AiAutonomyController],
  providers: [AiAutonomyService, AiAutomaticActionService, WorkerSecretGuard],
  exports: [AiAutonomyService, AiAutomaticActionService],
})
export class AiAutonomyModule {}
