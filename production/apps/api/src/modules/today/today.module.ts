import { Module } from "@nestjs/common";
import { AiAgentsModule } from "../ai-agents/ai-agents.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { AnalyticsModule } from "../analytics/analytics.module.js";
import { ApprovalsModule } from "../approvals/approvals.module.js";
import { CalendarEventsModule } from "../calendar-events/calendar-events.module.js";
import { CommunicationsModule } from "../communications/communications.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { MeetingsModule } from "../meetings/meetings.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { OpportunityMessagingModule } from "../opportunity-messaging/opportunity-messaging.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PipelinesModule } from "../pipelines/pipelines.module.js";
import { StakeholdersModule } from "../stakeholders/stakeholders.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { UsersTeamsModule } from "../users-teams/users-teams.module.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { TodayBriefingService } from "./today-briefing.service.js";
import { TodayController } from "./today.controller.js";
import { TodayOverviewService } from "./today-overview.service.js";
import { TodayPreferencesService } from "./today-preferences.service.js";
import { TodayService } from "./today.service.js";

/**
 * Dono de `GET /today/*` (doc 12 §3 Fase 2, "Meu Dia"; agregador da Fase 6 do doc 14).
 *
 * ⚠ Duas tabelas próprias entram nesta fase — `user_ui_preferences` (blocos ligados/desligados)
 * e `daily_briefings` (1 chamada de IA por dia por usuário). O resto continua sendo leitura
 * agregada em cima do método público de cada módulo dono, mesmo padrão do `AnalyticsModule`.
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    OpportunityMessagingModule,
    CommunicationsModule,
    ApprovalsModule,
    AiRunsModule,
    AiAgentsModule,
    PeopleModule,
    LeadsModule,
    PipelinesModule,
    StakeholdersModule,
    TasksModule,
    MeetingsModule,
    CalendarEventsModule,
    AnalyticsModule,
    UsersTeamsModule,
  ],
  controllers: [TodayController],
  providers: [
    HeavyQuotaService,
    TodayService,
    TodayOverviewService,
    TodayPreferencesService,
    TodayBriefingService,
  ],
  exports: [TodayService],
})
export class TodayModule {}
