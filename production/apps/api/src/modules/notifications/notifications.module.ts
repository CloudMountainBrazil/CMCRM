import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { NotificationsController } from "./notifications.controller.js";
import { NotificationsService } from "./notifications.service.js";

/** Dono de `notifications` (doc 10 §2 item 3, Fase 21). Não importa outros módulos de domínio — quem cria uma notificação por um evento próprio (ex. `ApprovalsService`) importa `NotificationsModule`, nunca o contrário. */
@Module({
  imports: [IdentityModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
