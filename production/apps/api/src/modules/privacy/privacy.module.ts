import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { DataExportService } from "./data-export.service.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";
import { PrivacyController } from "./privacy.controller.js";
import { PrivacyService } from "./privacy.service.js";

/** Fase 1 do doc 14: retenção, direito do titular, anonimização e exportação do tenant. */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [PrivacyController],
  providers: [PrivacyService, DataExportService, PrivacyTemporalClientService],
  exports: [PrivacyService, DataExportService],
})
export class PrivacyModule {}
