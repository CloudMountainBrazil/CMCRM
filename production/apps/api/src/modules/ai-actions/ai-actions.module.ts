import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { DedupModule } from "../dedup/dedup.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AiActionsController } from "./ai-actions.controller.js";
import { AiActionsService } from "./ai-actions.service.js";

/**
 * Fase 7 do doc 14 — dono do mecanismo real de "desfazer ação de IA" (`ai_action_undo_log`,
 * migration 0057, gravada desde a leva anterior). Reverte `tasks`/`people`/
 * `account_objections` diretamente (mesma exceção documentada já usada por
 * `AccountObjectionsService` — nenhum desses três módulos tinha `delete()`), e reusa
 * `OpportunitiesService.moveStage`/`.update()` + `LeadsService.update()` para os dois casos
 * que já têm validação de negócio própria (mudança de etapa, campo de lead).
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    LeadsModule,
    TasksModule,
    // Fase 1 do doc 20 — o desfazer do merge de campo de contato precisa do serviço dono de
    // `people` para restaurar o estado anterior (nunca UPDATE direto na tabela de outro módulo).
    PeopleModule,
    // Fase 3 do doc 20 — desfazer de merge é do `DedupService`.
    DedupModule,
  ],
  controllers: [AiActionsController],
  providers: [AiActionsService],
  exports: [AiActionsService],
})
export class AiActionsModule {}
