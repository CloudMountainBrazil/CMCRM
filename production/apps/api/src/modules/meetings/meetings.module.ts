import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { DocumentsModule } from "../documents/documents.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { MeetingRecordService } from "./meeting-record.service.js";
import { MeetingsController } from "./meetings.controller.js";
import { MeetingsService } from "./meetings.service.js";
import { MeetingsTemporalClientService } from "./meetings-temporal-client.service.js";
import { OpportunityVoiceNoteController } from "./opportunity-voice-note.controller.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    CompaniesModule,
    OpportunitiesModule,
    DocumentsModule,
    TasksModule,
  ],
  // Fase 7 do doc 14 — `OpportunityVoiceNoteController` mora aqui (não em `OpportunitiesModule`)
  // para não criar dependência circular entre os dois módulos, ver comentário no próprio arquivo.
  controllers: [MeetingsController, OpportunityVoiceNoteController],
  providers: [MeetingsService, MeetingsTemporalClientService, MeetingRecordService],
  exports: [MeetingsService],
})
export class MeetingsModule {}
