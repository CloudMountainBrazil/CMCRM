import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PasswordPolicyController } from "./password-policy.controller.js";
import { PasswordPolicyCoreModule } from "./password-policy-core.module.js";

/**
 * A política de senha da organização — as ROTAS (`GET`/`PUT /password-policy`, sob `OrgAdminGuard`).
 *
 * F4: o `PasswordPolicyService` saiu daqui para `PasswordPolicyCoreModule`, que explica por quê —
 * em resumo, `AuthModule` precisa do serviço e `IdentityModule` (que este módulo importa por causa
 * dos guards) passou a depender de `AuthModule`, fechando um ciclo que só aparece no boot.
 *
 * O serviço continua sendo REEXPORTADO daqui para quem já importava este módulo esperando obtê-lo
 * (`UsersTeamsModule`): a divisão é interna e não deve virar trabalho para os vizinhos.
 */
@Module({
  imports: [PasswordPolicyCoreModule, IdentityModule, PermissionsModule],
  controllers: [PasswordPolicyController],
  exports: [PasswordPolicyCoreModule],
})
export class PasswordPolicyModule {}
