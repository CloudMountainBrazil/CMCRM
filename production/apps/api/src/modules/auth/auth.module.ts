import { Module } from "@nestjs/common";
import { AuditEventModule } from "../audit/audit-event.module.js";
import { CmiamContingencyModule } from "../cmiam-contingency/cmiam-contingency.module.js";
import { PasswordPolicyCoreModule } from "../password-policy/password-policy-core.module.js";
import { AuthController } from "./auth.controller.js";
import { RecuperacaoService } from "./recuperacao.service.js";
import { AuthService } from "./auth.service.js";
import { LoginRateLimitGuard } from "./login-rate-limit.guard.js";
import { RateLimitCountersService } from "./rate-limit-counters.service.js";
import { RefreshRateLimitGuard } from "./refresh-rate-limit.guard.js";
import { SessaoPendenteGuard } from "./sessao-pendente.guard.js";
import { SessionRevocationCache } from "./session-revocation-cache.service.js";
import { SessionTokenService } from "./session-token.service.js";

/**
 * F4 do doc 17 (01/09/2026) — a autenticação própria do CMCRM.
 *
 * Este módulo NÃO importa `IdentityModule`, e isso é deliberado: `IdentityModule` é quem passa a
 * importar ESTE (o `JwtAuthGuard` precisa de `SessionTokenService` e do gate de senha do
 * `AuthService`). Importar nos dois sentidos fecharia um ciclo, e é por isso que as duas rotas
 * daqui que exigem token usam `SessaoPendenteGuard`, definido aqui dentro, em vez de
 * `JwtAuthGuard` — que de resto elas não poderiam usar mesmo, já que precisam funcionar com a
 * senha pendente.
 *
 * `AuthService` é exportado porque três outros módulos precisam dele por motivos que não são
 * "autenticar": `identity` (o gate no guard), `users-teams` (convite, redefinição, desativação
 * revogando sessões) e `organizations` (a senha do administrador no bootstrap).
 *
 * `SessionRevocationCache` (CMCRM-040) é exportado pelo mesmo motivo que `SessionTokenService`:
 * `JwtAuthGuard`, em `identity`, precisa do MESMO singleton que `AuthService` invalida ao
 * revogar — dois caches independentes (um por módulo) nunca se enxergariam.
 */
@Module({
  // `PasswordPolicyCoreModule` e NÃO `PasswordPolicyModule`: o segundo importa `IdentityModule`,
  // que importa este módulo — um ciclo que em ESM mata o boot com `Cannot access 'IdentityModule'
  // before initialization`, sem o typecheck ver nada. Ver o comentário do módulo core.
  imports: [PasswordPolicyCoreModule, CmiamContingencyModule, AuditEventModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionTokenService,
    SessionRevocationCache,
    RateLimitCountersService,
    RecuperacaoService,
    SessaoPendenteGuard,
    LoginRateLimitGuard,
    RefreshRateLimitGuard,
  ],
  exports: [AuthService, SessionTokenService, SessionRevocationCache, RecuperacaoService],
})
export class AuthModule {}
