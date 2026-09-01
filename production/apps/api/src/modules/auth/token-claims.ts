import type { JWTPayload } from "jose";

/**
 * F4 do doc 17 (01/09/2026) — O CONTRATO DAS CLAIMS, QUE NÃO MUDOU.
 *
 * Este tipo nasceu em `identity/infrastructure/keycloak-jwt.service.ts` e descrevia o que o
 * Keycloak punha no access token. Ele continua descrevendo exatamente a mesma coisa; o que mudou
 * é QUEM escreve: agora é `SessionTokenService`, deste produto, sobre a própria tabela `users`.
 *
 * Está num arquivo só de tipos, sem uma única importação de runtime, porque os nove consumidores
 * (guards, decorators, dois serviços de plataforma) precisam do contrato e nenhum deles precisa
 * do emissor. É o que impede o ciclo `identity` → `auth` → `identity`.
 *
 * ## O que cada claim afirma — e a única que trocou de significado
 *
 * `org_id`: array com UM elemento, o `organizations.id`. Continua array porque continua sendo a
 * mesma pergunta ("de quais organizações este sujeito é membro") e porque `extractOrganizationId`
 * continua recusando token com mais de um — o CMCRM segue sem modelar multi-org por usuário.
 *
 * `email` / `preferred_username`: o mesmo e-mail. É por ele que `OrgAdminGuard`,
 * `assertCapability` e `ViewerEmail` resolvem "quem está perguntando", e não mudar isso é o que
 * mantém esses três arquivos intocados nesta fase.
 *
 * `realm_access.roles`: os papéis que atravessam organizações — hoje só
 * `cmcrm-platform-operator`. Continua vindo DE DENTRO DO TOKEN, e não de `users`, pela razão que
 * o `PlatformOperatorGuard` já escrevia: `users` é por organização, e um direito que vale para a
 * instalação inteira não pode morar numa tabela recortada por tenant. A origem agora é a tabela
 * global `platform_operators` (migration 0084), lida no login.
 *
 * `sub`: **a única que mudou de significado, e para melhor.** Era o `sub` do Keycloak — um espaço
 * de UUID sem FK nenhuma para `users.id`, o que obrigava meia dúzia de serviços a re-resolver a
 * pessoa por e-mail e rendeu o comentário "`tenantContext.userId` é o sub do Keycloak, não
 * `users.id`" espalhado pelo código. Agora `sub` É o `users.id`: os dois espaços viraram um só.
 *
 * Nada quebra com isso porque nada dependia do valor antigo. Quem precisa da pessoa continua
 * usando `actorUserId` (populado como sempre) ou o e-mail; `withTenant()` continua gravando este
 * valor em `app.current_user_id`, GUC que nenhuma policy consulta (o helper `current_user_id()`
 * da migration 0001 existe, mas nenhuma policy o usa — conferido antes de mudar). Os comentários
 * antigos passaram a estar desatualizados em vez de errados: re-resolver por e-mail continua
 * dando a mesma pessoa.
 */
export interface CmcrmTokenClaims extends JWTPayload {
  org_id?: string[];
  preferred_username?: string;
  email?: string;
  realm_access?: { roles?: string[] };
  /** Id da linha em `user_sessions` que emitiu este token — é o que o logout revoga. */
  sid?: string;
}
