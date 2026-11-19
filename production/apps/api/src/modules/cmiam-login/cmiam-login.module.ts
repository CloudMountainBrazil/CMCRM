import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../cmiam-integration/cmiam-jwks-invalidation.js";
import { CMIAM_LINK_STATE, LigacaoSempreDisponivel } from "./cmiam-link-state.js";
import { CMIAM_LOGIN_CONFIG, lerConfigDoAmbiente } from "./cmiam-login.config.js";
import { CmiamLoginController } from "./cmiam-login.controller.js";
import { CmiamLoginService } from "./cmiam-login.service.js";
import { CmiamOidcService } from "./cmiam-oidc.service.js";

/**
 * F3 do CMIaM, M3-1 — o login único: `start`, `callback`, o `OidcClient` do SDK e o cache do JWKS.
 *
 * `CmiamOidcService` é também o provider de `CMIAM_JWKS_INVALIDATION` (o gancho de R18
 * `jwks_changed`, que antes era um no-op): o `CmiamIntegrationModule` importa este módulo e a rota
 * R18 passa a atualizar `iam_jwks_cache` de verdade. O serviço é exportado para a M3-2 (logout e
 * back-channel) reaproveitar o MESMO cliente, o MESMO cache e o MESMO canal fixado.
 *
 * `AuthModule` entra por `AuthService.abrirSessaoCmiam` e `revogarPorCmiamSid` (núcleo da M2-1).
 */
@Module({
  imports: [AuthModule],
  controllers: [CmiamLoginController],
  providers: [
    CmiamOidcService,
    CmiamLoginService,
    // Configuração lida do ambiente a cada primeira montagem; o teste a troca por uma própria.
    { provide: CMIAM_LOGIN_CONFIG, useValue: () => lerConfigDoAmbiente() },
    { provide: CMIAM_LINK_STATE, useClass: LigacaoSempreDisponivel },
    { provide: CMIAM_JWKS_INVALIDATION, useExisting: CmiamOidcService },
  ],
  exports: [CmiamOidcService, CmiamLoginService, CMIAM_JWKS_INVALIDATION, CMIAM_LINK_STATE],
})
export class CmiamLoginModule {}
