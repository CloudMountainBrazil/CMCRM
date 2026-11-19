import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CmiamLoginModule } from "../cmiam-login/cmiam-login.module.js";
import {
  CMIAM_RECONCILIATION_SOURCE,
  CmiamLinkProberService,
  SEM_PENDENCIA_DE_RECONCILIACAO,
} from "./cmiam-link-prober.service.js";
import {
  CMIAM_SECURITY_EVENTS_NOTICE,
  CmiamSecurityFeedService,
} from "./cmiam-security-feed.service.js";

/**
 * F3 do CMIaM, C-1 — a contingência, parte 1: o sondador e a máquina de estados da ligação
 * (`iam_link_state`), o feed de eventos de segurança P05 e o gancho do aviso R18. O LEITOR do
 * estado para o `start` (`CmiamLinkStateService`) mora no `CmiamLoginModule`; o GATE do verificador
 * (`ContingenciaPelaLigacao`) mora no `CmiamContingencyModule` (C-2a). Este módulo existe à parte
 * porque precisa do `AuthModule` (revogar sessões) e do cliente OIDC, e o `AuthModule` já importa
 * o `CmiamContingencyModule`: reuni-los criaria um ciclo.
 */
@Module({
  imports: [AuthModule, CmiamLoginModule],
  providers: [
    CmiamSecurityFeedService,
    CmiamLinkProberService,
    { provide: CMIAM_SECURITY_EVENTS_NOTICE, useExisting: CmiamSecurityFeedService },
    { provide: CMIAM_RECONCILIATION_SOURCE, useValue: SEM_PENDENCIA_DE_RECONCILIACAO },
  ],
  exports: [
    CmiamSecurityFeedService,
    CmiamLinkProberService,
    CMIAM_SECURITY_EVENTS_NOTICE,
    CMIAM_RECONCILIATION_SOURCE,
  ],
})
export class CmiamLinkModule {}
