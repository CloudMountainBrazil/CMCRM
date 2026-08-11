import { Module } from "@nestjs/common";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { ApprovalsModule } from "../approvals/approvals.module.js";
import { CommunicationsModule } from "../communications/communications.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PipelinesModule } from "../pipelines/pipelines.module.js";
import { TodayController } from "./today.controller.js";
import { TodayService } from "./today.service.js";

/**
 * Dono de `GET /today/*` (doc 12 §3 Fase 2, "Meu Dia") — nenhuma tabela própria, só leitura
 * agregada em cima do `list()`/método público de cada módulo dono, mesmo padrão já usado por
 * `AnalyticsModule` (Fase 11 do Gate F).
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    CommunicationsModule,
    ApprovalsModule,
    AiRunsModule,
    PeopleModule,
    LeadsModule,
    PipelinesModule,
  ],
  controllers: [TodayController],
  providers: [TodayService],
  exports: [TodayService],
})
export class TodayModule {}
