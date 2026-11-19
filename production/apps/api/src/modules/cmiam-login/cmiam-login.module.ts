import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CmiamContingencyModule } from "../cmiam-contingency/cmiam-contingency.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../cmiam-integration/cmiam-jwks-invalidation.js";
import { CmiamAuditoria } from "./cmiam-auditoria.js";
import { CMIAM_LINK_STATE, CmiamLinkStateService } from "./cmiam-link-state.js";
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
 * C-1: `CmiamLinkStateService` é o provider de `CMIAM_LINK_STATE` (lê `iam_link_state`; antes, um
 * leitor que respondia sempre "disponível") e `CmiamAuditoria` grava `auth.cmiam.*` em `audit_log`.
 *
 * `AuthModule` entra por `AuthService.abrirSessaoCmiam` e `revogarPorCmiamSid` (núcleo da M2-1).
 */
@Module({
  imports: [AuthModule, CmiamContingencyModule],
  controllers: [CmiamLoginController],
  providers: [
    CmiamOidcService,
    CmiamLoginService,
    // Configuração lida do ambiente a cada primeira montagem; o teste a troca por uma própria.
    { provide: CMIAM_LOGIN_CONFIG, useValue: () => lerConfigDoAmbiente() },
    CmiamAuditoria,
    CmiamLinkStateService,
    // O `start` lê o estado REAL da ligação (`iam_link_state`, mantido pelo sondador do C-1).
    { provide: CMIAM_LINK_STATE, useExisting: CmiamLinkStateService },
    { provide: CMIAM_JWKS_INVALIDATION, useExisting: CmiamOidcService },
  ],
  exports: [
    CmiamOidcService,
    CmiamLoginService,
    CmiamAuditoria,
    CmiamLinkStateService,
    CMIAM_JWKS_INVALIDATION,
    CMIAM_LINK_STATE,
  ],
})
export class CmiamLoginModule {}
