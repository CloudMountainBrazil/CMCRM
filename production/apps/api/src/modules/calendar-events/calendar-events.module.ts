import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CalendarEventsController } from "./calendar-events.controller.js";
import { CalendarEventsService } from "./calendar-events.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [CalendarEventsController],
  providers: [CalendarEventsService],
  exports: [CalendarEventsService],
})
export class CalendarEventsModule {}
