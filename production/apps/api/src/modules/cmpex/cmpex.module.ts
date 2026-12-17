import { Module } from "@nestjs/common";
import { AuditEventModule } from "../audit/audit-event.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CmpexAdminController } from "./cmpex-admin.controller.js";
import { CmpexInboundController } from "./cmpex-inbound.controller.js";
import { CmpexInboundService } from "./cmpex-inbound.service.js";
import { CmpexOutboxDrainerService } from "./cmpex-outbox-drainer.service.js";
import { CmpexPairKeyVerifierService } from "./cmpex-pair-key-verifier.service.js";

/**
 * CMPEX F7, K1-CRM-B — o par CMCRM <-> CMPEX: o outbox de saída (gatilho 0161 + drenador), a porta de
 * máquina `external/cmpex/v1` (leitura por cursor, retrato, vínculo com projetos, receptor de aditivo)
 * e a retomada administrativa. Módulo próprio e independente do PreSales: não importa nem reaproveita
 * `PresalesInboundModule`, a credencial de pré-venda, `chamar_webhook` nem sessão humana.
 */
@Module({
  imports: [IdentityModule, PermissionsModule, AuditEventModule],
  controllers: [CmpexInboundController, CmpexAdminController],
  providers: [CmpexPairKeyVerifierService, CmpexInboundService, CmpexOutboxDrainerService],
  exports: [CmpexOutboxDrainerService],
})
export class CmpexModule {}
