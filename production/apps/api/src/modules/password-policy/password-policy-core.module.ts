import { Module } from "@nestjs/common";
import { PasswordPolicyService } from "./password-policy.service.js";

/**
 * F4 do doc 17 (01/09/2026) — O SERVIÇO DA POLÍTICA, SEM O CONTROLLER DELE.
 *
 * Este módulo existe para quebrar um ciclo REAL, e vale registrar como ele apareceu porque o
 * typecheck não o pega: a F4 fez `IdentityModule` importar `AuthModule` (o `JwtAuthGuard` passou a
 * verificar o token com `SessionTokenService` e a consultar o gate de senha), e `AuthModule`
 * precisa de `PasswordPolicyService` — mas `PasswordPolicyModule` importa `IdentityModule`, porque
 * as rotas dele rodam sob `JwtAuthGuard`/`OrgAdminGuard`.
 *
 *     AuthModule → PasswordPolicyModule → IdentityModule → AuthModule
 *
 * Em ESM isso não é um aviso do Nest: é `ReferenceError: Cannot access 'IdentityModule' before
 * initialization` no boot, com o processo morrendo antes de servir a primeira requisição. Só
 * aparece rodando o servidor — `tsc --noEmit` passa limpo, porque o ciclo é de VALOR em tempo de
 * carga, não de tipo.
 *
 * **A saída não foi `forwardRef`.** Ele funcionaria (adia a referência para dentro de uma função e
 * mata o TDZ), mas manteria o ciclo de pé, esperando o próximo arquivo a entrar nele. Separar o
 * serviço do controller elimina o ciclo em vez de contorná-lo, e a divisão é honesta: LER a
 * política é uma necessidade de meio produto (o gate de senha, o convite, a redefinição); EDITÁ-LA
 * por HTTP é uma rota de administração como qualquer outra.
 *
 * **Uma instância só, e isso importa.** `PasswordPolicyService` guarda um cache de 30 segundos
 * (`lerPolitica` entra no caminho de toda requisição autenticada), limpo pela própria gravação.
 * Declarar o serviço como provider em dois módulos daria duas instâncias com dois caches, e salvar
 * a política pela rota limparia só um deles — o gate continuaria decidindo pela regra antiga por
 * até meio minuto, sem nada indicando por quê. É por isso que ele é provido AQUI e só aqui, e
 * quem precisa dele importa este módulo.
 */
@Module({
  providers: [PasswordPolicyService],
  exports: [PasswordPolicyService],
})
export class PasswordPolicyCoreModule {}
