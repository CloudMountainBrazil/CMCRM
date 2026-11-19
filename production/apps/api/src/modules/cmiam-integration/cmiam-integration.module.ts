import { Module } from "@nestjs/common";
import { CmiamExternalController } from "./cmiam-external.controller.js";

/**
 * F3 do CMIaM — base de integração do CMCRM com o CMIaM (onda 1).
 *
 * Hoje: a porta de máquina `/api/external/cmiam` (esqueleto, responde 404). O guard de bloqueio
 * em `managed` (`ManagedModeBlockGuard`) NÃO é provider daqui: ele só depende do `KYSELY_DB`
 * global e é instanciado pelo módulo de cada controller que o cita em `@UseGuards`.
 * `/api/auth/cmiam/*` (login único) é da frente B seguinte.
 */
@Module({
  controllers: [CmiamExternalController],
})
export class CmiamIntegrationModule {}
