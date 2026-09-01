import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { IdentityController } from "./identity.controller.js";

/**
 * F4 do doc 17 (01/09/2026) — este módulo perdeu os dois serviços que o definiam.
 *
 * `KeycloakJwtService` (verificação de token pelo JWKS do realm) e `KeycloakAdminService` (criar
 * organization/usuário no realm) foram APAGADOS, não desligados: o que eles faziam agora é feito
 * por `AuthModule` e por `users-teams`/`organizations` diretamente sobre o Postgres. Deixá-los
 * parados no repositório seria manter dois arquivos que lêem `KEYCLOAK_*` — variáveis que a F5
 * remove — e que quebrariam o typecheck no instante em que alguém voltasse a importá-los. É a
 * mesma decisão que a F2 tomou sobre `web/src/auth/oidc.ts` no CMSaaS.
 *
 * O que sobrou aqui é o que sempre foi de `identity` e continua sendo: `JwtAuthGuard`, os três
 * decorators de request (`@TenantCtx`, `@AuthClaims`, `@ViewerEmail`) e `GET /session`.
 *
 * `AuthModule` é importado E REEXPORTADO: os ~20 módulos que fazem `imports: [IdentityModule]` o
 * fazem para que `JwtAuthGuard` possa ser instanciado nas rotas deles, e o guard depende de
 * `SessionTokenService` e `AuthService`. Sem o reexport, cada um desses módulos teria de importar
 * `AuthModule` também — vinte lugares para esquecer um.
 */
@Module({
  imports: [AuthModule],
  controllers: [IdentityController],
  exports: [AuthModule],
})
export class IdentityModule {}
