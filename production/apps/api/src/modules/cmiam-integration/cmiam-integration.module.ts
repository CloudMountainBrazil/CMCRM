import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CmiamExternalController } from "./cmiam-external.controller.js";
import { CMIAM_JWKS_INVALIDATION, NoopCmiamJwksInvalidation } from "./cmiam-jwks-invalidation.js";
import { CmiamMachineLimits } from "./cmiam-machine-limits.js";
import { CmiamMachineAuthService } from "./cmiam-machine-auth.service.js";
import { CmiamMachineRoutesService } from "./cmiam-machine-routes.service.js";

/**
 * F3 do CMIaM — base de integração do CMCRM com o CMIaM.
 *
 * Hoje: a porta de máquina `/api/external/cmiam` com o verificador do SDK e as rotas R01, R08,
 * R14, R15, R16 e R18. O guard de bloqueio em `managed` (`ManagedModeBlockGuard`) NÃO é provider
 * daqui: ele só depende do `KYSELY_DB` global e é instanciado pelo módulo de cada controller que o
 * cita em `@UseGuards`. `/api/auth/cmiam/*` (login único) é da frente B seguinte.
 *
 * `AuthModule` entra só para R16 chamar `revogarSessoesDoUsuario` (mesmo singleton do cache de
 * revogação que o `JwtAuthGuard` consulta). `CMIAM_JWKS_INVALIDATION` é o gancho de R18
 * `jwks_changed`: no-op registrado até o M3-1 trocar o provider.
 */
@Module({
  imports: [AuthModule],
  controllers: [CmiamExternalController],
  providers: [
    { provide: CmiamMachineLimits, useFactory: () => new CmiamMachineLimits() },
    CmiamMachineAuthService,
    CmiamMachineRoutesService,
    { provide: CMIAM_JWKS_INVALIDATION, useClass: NoopCmiamJwksInvalidation },
  ],
})
export class CmiamIntegrationModule {}
