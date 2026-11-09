import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AutomationsController } from "./automations.controller.js";
import { AutomationRulesService } from "./automation-rules.service.js";

/**
 * U-CRMB-22 onda 2. Módulo-folha, mesmo raciocínio de `CustomFieldsModule`: não importa
 * `CompaniesModule`/`PeopleModule`/`LeadsModule`/`OpportunitiesModule` nem `TasksModule`/
 * `NotificationsModule` — a EXECUÇÃO da ação roda no Temporal (`infra/temporal/src/
 * automations`), processo separado sem NestJS DI; este módulo só cobre o CRUD da regra.
 * `enqueueAutomationRuns` (`automation-enqueue.ts`) é exportado como função solta, não
 * precisa de provider — os ganchos da próxima onda importam o arquivo direto.
 */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AutomationsController],
  providers: [AutomationRulesService],
})
export class AutomationsModule {}
