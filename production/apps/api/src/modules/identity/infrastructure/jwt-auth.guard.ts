import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { getCurrentTraceId } from "../../../observability/trace-propagation.js";
import { AuthService } from "../../auth/auth.service.js";
import { contaDesativada } from "../../auth/conta-desativada.js";
import { SessionRevocationCache } from "../../auth/session-revocation-cache.service.js";
import { SessionTokenService } from "../../auth/session-token.service.js";
import type { CmcrmTokenClaims } from "../../auth/token-claims.js";

/**
 * Fronteira de tenant só a partir de um token verificado (ADR 0004 §4 item 2) — nunca de
 * parâmetro de URL, header não assinado ou corpo de requisição. Anexa `tenantContext` na
 * request para os controllers lerem via `@TenantCtx()` (ver tenant-context.decorator.ts).
 *
 * ## O que a F4 mudou aqui, e o que ela deliberadamente não mudou
 *
 * MUDOU a origem: `KeycloakJwtService` (JWKS do realm, RS256) deu lugar a `SessionTokenService`
 * (segredo da instalação, HS256), e `claims.sub` passou a ser o `users.id` real em vez de um id do
 * realm sem FK para lugar nenhum. Tudo o mais nesta cadeia — a verificação de assinatura antes de
 * qualquer coisa, o `org_id` extraído do token e nunca da requisição, o `withTenant()` que grava
 * as GUCs, a RLS do Postgres — está exatamente onde estava.
 *
 * NÃO MUDOU nenhuma das três decisões que fases anteriores registraram aqui, porque nenhuma delas
 * dependia do Keycloak:
 *
 *   1. **A resolução do usuário fica FORA do try/catch da verificação** (achado Médio da revisão
 *      pós-Fase-11): um `catch` único fazia erro de banco virar 401 com mensagem crua do driver
 *      vazada ao cliente, derrubando login em massa por instabilidade pontual.
 *   2. **Falha ao resolver nunca derruba a autenticação** — só deixa `actorUserId` indefinido.
 *   3. **Estado terminal barra o token JÁ EMITIDO** (Fase 1 do doc 14). Antes isso existia porque
 *      desabilitar a conta no realm não invalidava um JWT em circulação; agora existe porque
 *      revogar a sessão também não invalida — um access token é auto-contido dos dois jeitos, e
 *      esta continua sendo a única checagem que age no mesmo instante.
 *
 * ## O gate de senha, que é novo
 *
 * `precisaTrocarSenha()` responde por troca definida pelo administrador E por senha vencida pela
 * validade da política, numa pergunta só (ver `AuthService`). Ele fica AQUI, e não em cada
 * controller, porque "toda requisição autenticada" é exatamente o escopo dele — e porque o jeito
 * de esquecer um gate é ter dois lugares que decidem autenticação.
 *
 * As duas rotas que precisam funcionar com a senha pendente (`POST /auth/change-password` e
 * `GET /auth/password-policy`) não passam por este guard: usam `SessaoPendenteGuard`, que é este
 * mesmo caminho sem a última pergunta. Um decorator de exceção lido por `Reflector` teria sido o
 * outro desenho, e é o que se esquece ligado.
 */
/**
 * CMCRM-040 (QA E2E 08/11/2026): `verify()` só confere assinatura/iss/aud/exp — nunca consultou
 * `user_sessions`, então um access token com `sid` já revogado (logout, troca de senha) continuava
 * sendo aceito até expirar por conta própria (TTL grampeado em 5-60 min, `SessionTokenService`).
 *
 * `user_sessions` não tem RLS (mesmo motivo do comentário em `AuthService.revogarSessoesDoUsuario`
 * — consulta direto por `this.db`, fora de `withTenant()`), e esta checagem roda em TODA requisição
 * autenticada da API — daí `SessionRevocationCache` (compartilhado com `AuthService`, que o
 * invalida ATIVAMENTE no instante de cada logout/rotação/troca de senha/desativação — ver aquele
 * arquivo): só uma consulta nova por `sid` quando o cache não tem resposta confiável.
 *
 * Erro de banco na consulta é tratado como a resolução de `actorUserId` abaixo: nunca derruba a
 * autenticação (mesma filosofia já registrada nesta classe — instabilidade pontual não pode
 * desconectar todo mundo). O controle real contra token revogado continua sendo a leitura que
 * funciona; esta é só a postura de falha quando a própria leitura não funciona.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    @Inject(SessionTokenService) private readonly sessionTokens: SessionTokenService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(SessionRevocationCache) private readonly revocationCache: SessionRevocationCache,
  ) {}

  private async sessaoRevogada(sid: string): Promise<boolean> {
    const emCache = this.revocationCache.estaRevogado(sid);
    if (emCache !== undefined) return emCache;

    let revogado: boolean;
    try {
      const linha = await this.db
        .selectFrom("user_sessions")
        .select(["revoked_at"])
        .where("id", "=", sid)
        .executeTakeFirst();
      // Sessão inexistente conta como revogada: um `sid` que nunca existiu em `user_sessions`
      // não pode ser mais confiável do que um que existiu e foi encerrado.
      revogado = !linha || linha.revoked_at !== null;
    } catch (error) {
      this.logger.error(
        `falha ao consultar revogação da sessão ${sid}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
    if (revogado) this.revocationCache.marcarRevogado(sid);
    else this.revocationCache.lembrarValido(sid);
    return revogado;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & { tenantContext?: TenantContext; authClaims?: CmcrmTokenClaims }
      >();
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Authorization: Bearer <token> ausente");
    }
    const accessToken = header.slice("Bearer ".length);

    let claims: CmcrmTokenClaims;
    let organizationId: string;
    try {
      claims = await this.sessionTokens.verify(accessToken);
      organizationId = this.sessionTokens.extractOrganizationId(claims);
    } catch (error) {
      // Log real do motivo (nunca o token em si) — sem isso, todo 401 é indistinguível na
      // borda (expirado? assinatura inválida? issuer errado? sem org_id?).
      this.logger.warn(
        `token rejeitado: ${error instanceof Error ? error.message : String(error)}`,
      );
      // CMCRM-P3-006 (Fase 3, segurança — Médio): a mensagem real de `jose` funciona como
      // oráculo de configuração para um chamador anônimo (distingue issuer/audience/algoritmo/
      // assinatura esperados) — nunca sai na resposta, só no log acima.
      throw new UnauthorizedException("token inválido");
    }

    // CMCRM-040: o `sid` identifica a sessão que emitiu este access token — se ela já foi
    // revogada (logout, troca de senha, desativação, reuso de refresh detectado), o token para
    // de ser aceito AGORA, em vez de só quando `exp` chegar sozinho.
    const sid = typeof claims.sid === "string" ? claims.sid : undefined;
    if (sid && (await this.sessaoRevogada(sid))) {
      if (await this.auth.revogadaPorDesativacao(sid)) throw contaDesativada();
      throw new UnauthorizedException("sessão encerrada — faça login novamente");
    }

    /**
     * F4: a resolução é por `claims.sub`, que agora É o `users.id` — o mesmo espaço de UUID, sem
     * a tradução por e-mail que existia porque o `sub` do Keycloak vinha de outro espaço. O
     * e-mail continua no token e continua sendo o que `OrgAdminGuard`, `assertCapability` e
     * `ViewerEmail` usam; nada disso mudou, e é por isso que aqueles arquivos não foram tocados.
     *
     * Deliberadamente FORA do try/catch acima: erro de banco aqui não é token inválido.
     */
    let resolvido:
      | {
          id: string;
          status: string;
          must_change_password: boolean;
          password_changed_at: Date | null;
        }
      | undefined;
    const sub = typeof claims.sub === "string" ? claims.sub : undefined;
    if (sub) {
      try {
        resolvido = (await withTenant(this.db, { organizationId }, async (trx) =>
          trx
            .selectFrom("users")
            .select(["id", "status", "must_change_password", "password_changed_at"])
            .where("id", "=", sub)
            .executeTakeFirst(),
        )) as typeof resolvido;
      } catch (error) {
        this.logger.error(
          `falha ao resolver actorUserId (organizationId=${organizationId}): ${error instanceof Error ? error.message : String(error)}`,
        );
        resolvido = undefined;
      }
    }

    // Escopo deliberado, herdado da Fase 1 do doc 14: só nega quando a linha EXISTE e está em
    // estado terminal. Token sem linha correspondente e falha de infraestrutura seguem
    // autenticados com `actorUserId` indefinido — mudar isso derrubaria autenticação em massa
    // por instabilidade pontual de banco. O risco residual é coberto pelos guards de
    // capacidade, que são fail-closed (`permissions/capability.ts`).
    if (resolvido && (resolvido.status === "inativo" || resolvido.status === "removido")) {
      this.logger.warn(
        `acesso negado a usuário ${resolvido.status} (organizationId=${organizationId})`,
      );
      throw contaDesativada();
    }

    if (resolvido && (await this.auth.precisaTrocarSenha({ organizationId }, resolvido))) {
      /**
       * 403 com um CÓDIGO, e não uma frase: é o front que decide para onde mandar a pessoa, e ele
       * não pode depender do texto da mensagem para isso. O mesmo código responde pelos dois
       * motivos (troca definida por administrador e senha vencida) porque os dois levam à mesma
       * tela — não há tela nova de "sua senha expirou", como não há nos outros dois produtos.
       */
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "é preciso definir uma senha nova antes de continuar",
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // Fase 6, item 4 (doc 10 §3): `request.id` já foi gerado pelo pino (`genReqId`) antes de o
    // Fastify invocar o pipeline do Nest, e o span HTTP ativo do OTel já existe antes de Guards
    // rodarem. Propagados via `TenantContext` para toda a pilha (`withTenant()` grava as GUCs
    // correspondentes; migration 0014 correlaciona com `audit_log`).
    request.tenantContext = {
      organizationId,
      // F4: `userId` e `actorUserId` passaram a ser o MESMO valor, porque os dois espaços de
      // UUID viraram um só. Os dois campos continuam existindo (e `withTenant` continua
      // gravando GUCs separadas) porque `actorUserId` é o que `audit_log_capture()` lê e é
      // nulo em job de sistema — a distinção continua real, só deixou de ser entre dois
      // sistemas de identidade.
      userId: resolvido?.id ?? sub,
      actorUserId: resolvido?.id,
      requestId: request.id,
      traceId: getCurrentTraceId(),
    };
    request.authClaims = claims;
    return true;
  }
}
