import { Module } from "@nestjs/common";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TasksController } from "./tasks.controller.js";
import { TasksService } from "./tasks.service.js";

// Fase 7 do doc 14 — `AiRunsModule` é módulo-folha (só depende de Identity/Permissions), entra
// aqui sem criar dependência circular, para `TasksService.create` poder gravar
// `ai_action_undo_log` quando `dto.origin` é `'ia'`/`'reuniao'`.
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    CompaniesModule,
    OpportunitiesModule,
    PeopleModule,
    AiRunsModule,
  ],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
