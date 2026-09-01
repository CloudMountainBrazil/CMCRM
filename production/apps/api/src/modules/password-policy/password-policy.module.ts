import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PasswordPolicyController } from "./password-policy.controller.js";
import { PasswordPolicyService } from "./password-policy.service.js";

/**
 * F3 do doc 17 (01/09/2026) — a política de senha da organização.
 *
 * `exports` existe porque `UsersTeamsService` consome este serviço: a senha temporária do convite
 * é a única senha que este produto gera hoje, e ela passa a ser montada segundo a política.
 */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [PasswordPolicyController],
  providers: [PasswordPolicyService],
  exports: [PasswordPolicyService],
})
export class PasswordPolicyModule {}
