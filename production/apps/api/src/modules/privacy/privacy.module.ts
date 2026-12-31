import { Module } from "@nestjs/common";
import { AuditEventModule } from "../audit/audit-event.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TenantExportJobService } from "./tenant-export-job.service.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { PrivacyController } from "./privacy.controller.js";
import { PrivacyService } from "./privacy.service.js";
import { PairErasureService } from "./pair-erasure.service.js";
import { ConfirmacaoDeIdentidadeService } from "./confirmacao-de-identidade.service.js";
import { PreviaService } from "./previa.service.js";
import { AtendimentoTitularService } from "./atendimento-titular.service.js";

/** Fase 1 do doc 14: retenção, direito do titular, anonimização e exportação do tenant. */
@Module({
  imports: [IdentityModule, PermissionsModule, AuditEventModule],
  controllers: [PrivacyController],
  providers: [
    // Fase 3 (A10): cota de rota pesada — ver `heavy-quota.service.ts`.
    HeavyQuotaService,
    PrivacyService,
    PairErasureService,
    TenantExportJobService,
    PrivacyTemporalClientService,
    ConfirmacaoDeIdentidadeService,
    PreviaService,
    AtendimentoTitularService,
  ],
  exports: [PrivacyService, TenantExportJobService],
})
export class PrivacyModule {}
