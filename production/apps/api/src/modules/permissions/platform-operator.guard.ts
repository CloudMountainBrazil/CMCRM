import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { CmcrmTokenClaims } from "../identity/infrastructure/keycloak-jwt.service.js";

/**
 * Fase 5 do doc 14 (D6, ADR 0013 §2.8) — quem pode **agir** sobre o Sistema de Atualização de
 * Produção. Ler (versão atual, versão nova, histórico) é de `org_admin` e continua em
 * `OrgAdminGuard`; acionar uma atualização exige o papel de REALM `cmcrm-platform-operator`.
 *
 * ## Por que não bastava `org_admin`
 *
 * `org_admin` é administrador da **própria organização** — a permissão certa para tudo que este
 * produto faz, porque tudo que este produto faz é de um tenant. Atualizar não é: existe um
 * `git checkout` só, um worker só, um banco só. Autorizar por `org_admin` deixaria o admin de um
 * cliente derrubar (ou trocar a versão de) a instalação de todos os outros. O papel de realm é a
 * única credencial neste sistema que não pertence a organização nenhuma, que é exatamente a
 * propriedade que a decisão exige.
 *
 * ## Por que o papel é lido do TOKEN e não de uma tabela
 *
 * Porque a tabela `users` é por organização (RLS), e um direito que atravessa organizações não
 * pode morar nela sem virar mentira de escopo. O `realm_access.roles` vem dentro do JWT que
 * `JwtAuthGuard` já verificou por assinatura RS256 contra o JWKS do realm — o mesmo mecanismo que
 * prova o `org_id`. Confiar nele aqui é confiar exatamente no que já se confia para o resto.
 *
 * ## O que este guard NÃO faz
 *
 * Não substitui `OrgAdminGuard`: as rotas de ação usam os **dois**, nesta ordem
 * (`JwtAuthGuard, OrgAdminGuard, PlatformOperatorGuard`). Ter o papel de realm sem ser admin de
 * organização nenhuma não deveria bastar para agir sobre a instalação de um cliente — e o
 * contrário (ser admin de um cliente) já se sabe que não basta. As duas condições são
 * independentes e as duas precisam valer.
 */
export const PAPEL_OPERADOR_DE_PLATAFORMA = "cmcrm-platform-operator";

@Injectable()
export class PlatformOperatorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { authClaims?: CmcrmTokenClaims }>();
    const claims = request.authClaims;
    if (!claims) {
      // Sem claims, `JwtAuthGuard` não rodou (ou rodou e não populou). Negar é a única resposta
      // segura: a alternativa seria autorizar porque não deu para verificar.
      throw new ForbiddenException("sessão sem credencial verificada");
    }
    const papeis = claims.realm_access?.roles ?? [];
    if (!papeis.includes(PAPEL_OPERADOR_DE_PLATAFORMA)) {
      throw new ForbiddenException(
        `ação restrita ao Operador de Plataforma (papel de realm "${PAPEL_OPERADOR_DE_PLATAFORMA}"): administrar a própria organização não autoriza trocar a versão da instalação inteira`,
      );
    }
    return true;
  }
}

/** Leitura sem exceção — a tela usa para desabilitar o botão e explicar por quê, em vez de deixar o usuário descobrir com um 403. */
export function temPapelDeOperador(claims: CmcrmTokenClaims | undefined): boolean {
  return (claims?.realm_access?.roles ?? []).includes(PAPEL_OPERADOR_DE_PLATAFORMA);
}
