import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AccountObjectionsController } from "./account-objections.controller.js";
import { AccountObjectionsService } from "./account-objections.service.js";

/**
 * Doc 14 Fase 7 (migration 0057). `IdentityModule`/`PermissionsModule` entram aqui (Fase 7,
 * ampliada) só para os guards do controller HTTP novo (`JwtAuthGuard`/`BusinessWriteGuard`) —
 * o serviço em si continua módulo-folha (só depende de `KYSELY_DB`), usado tanto pelo
 * controller quanto direto pelo executor de aprovação (`AiApprovalDecisionListener`, em
 * `ai-agents`) sem dependência circular.
 */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AccountObjectionsController],
  providers: [AccountObjectionsService],
  exports: [AccountObjectionsService],
})
export class AccountObjectionsModule {}
