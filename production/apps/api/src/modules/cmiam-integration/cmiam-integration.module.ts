import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { ContingencyGrantsController } from "../cmiam-contingency/contingency-grants.controller.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CmiamContingencyModule } from "../cmiam-contingency/cmiam-contingency.module.js";
import { CmiamLinkModule } from "../cmiam-contingency/cmiam-link.module.js";
import { CmiamLoginModule } from "../cmiam-login/cmiam-login.module.js";
import { UserAuditPurgerModule } from "../users-teams/user-audit-purger.js";
import { CmiamBackchannelService } from "./cmiam-backchannel.service.js";
import { CmiamExternalController } from "./cmiam-external.controller.js";
import { CmiamMachineLimits } from "./cmiam-machine-limits.js";
import { CmiamMachineAuthService } from "./cmiam-machine-auth.service.js";
import { CmiamProductEventsService } from "./cmiam-product-events.service.js";
import { CmiamLogoutOutboxService } from "./cmiam-logout-outbox.service.js";
import { CmiamMachineRoutesService } from "./cmiam-machine-routes.service.js";
import { CMIAM_OIDC_RUNTIME, EnvCmiamOidcRuntime } from "./cmiam-oidc-runtime.js";
import { CmiamSessionExitController } from "./cmiam-session-exit.controller.js";

/**
 * F3 do CMIaM — base de integração do CMCRM com o CMIaM.
 *
 * Hoje: a porta de máquina `/api/external/cmiam` com o verificador do SDK e as rotas R01, R08,
 * R14, R15, R16 e R18. O guard de bloqueio em `managed` (`ManagedModeBlockGuard`) NÃO é provider
 * daqui: ele só depende do `KYSELY_DB` global e é instanciado pelo módulo de cada controller que o
 * cita em `@UseGuards`. `start` e `callback` do login único são do `CmiamLoginModule` (M3-1).
 *
 * `AuthModule` entra só para R16 chamar `revogarSessoesDoUsuario` (mesmo singleton do cache de
 * revogação que o `JwtAuthGuard` consulta). Saída global (M3-2): `CmiamSessionExitController`
 * (`/auth/cmiam/logout` e `/auth/cmiam/backchannel-logout`), a fila `CmiamLogoutOutboxService` e o
 * cliente OIDC do SDK (`CMIAM_OIDC_RUNTIME`). Esse cliente é o MESMO do login único: o
 * `CmiamLoginModule` (M3-1) o monta (um só `OidcClient`, um só `JwksCache`, o `iam_jwks_cache`) e
 * também fornece `CMIAM_JWKS_INVALIDATION`, o gancho de R18 `jwks_changed`.
 */
@Module({
  imports: [
    AuthModule,
    CmiamLoginModule,
    CmiamContingencyModule,
    CmiamLinkModule,
    UserAuditPurgerModule,
    IdentityModule,
    PermissionsModule,
  ],
  controllers: [CmiamExternalController, CmiamSessionExitController, ContingencyGrantsController],
  providers: [
    { provide: CmiamMachineLimits, useFactory: () => new CmiamMachineLimits() },
    CmiamMachineAuthService,
    CmiamMachineRoutesService,
    CmiamLogoutOutboxService,
    CmiamProductEventsService,
    CmiamBackchannelService,
    { provide: CMIAM_OIDC_RUNTIME, useClass: EnvCmiamOidcRuntime },
  ],
  exports: [CMIAM_OIDC_RUNTIME],
})
export class CmiamIntegrationModule {}
