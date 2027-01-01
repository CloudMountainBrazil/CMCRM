import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  getEffectiveBlockMode as queryEffectiveBlockMode,
  type BlockMode,
} from "./license-block-mode.js";

const CACHE_TTL_MS = 30_000;
/** Por quanto tempo o último `block_mode` lido com sucesso vale quando o banco falha (S-CRM-08). */
const STALE_GOOD_MS = 5 * 60_000;
/** Depois de uma falha de leitura, quanto esperar antes de bater no banco de novo. */
const FAILED_RETRY_MS = 5_000;
/** `Retry-After` (s) das recusas 503 da porta de máquina do PreSales. */
const MACHINE_RETRY_AFTER_S = 60;

/**
 * SEGINFO (07/12/2026, condição 1): só falha de INFRAESTRUTURA, o banco inalcançável, pode
 * reaproveitar o último modo bom. Qualquer outro erro (consulta recusada, dado inesperado,
 * bug) nega na hora, sem janela. Quando o banco RESPONDE, vale a resposta, nunca o cache.
 *
 * Reconhece: classe 08 (conexão), 53 (recurso), 57P01/57P02/57P03 (desligando/caiu/subindo) do
 * Postgres, códigos de rede do Node e as mensagens do próprio `pg` para conexão perdida ou
 * pool sem conexão. Em dúvida, NÃO é infra (fail-closed).
 */
const INFRA_NODE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
const INFRA_PG_MESSAGES = [
  "timeout exceeded when trying to connect",
  "connection terminated",
  "client has encountered a connection error",
  "the database system is starting up",
  "the database system is shutting down",
  "cannot use a pool after calling end",
];

export function isDbInfraError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; errors?: unknown };
  if (typeof e.code === "string") {
    if (INFRA_NODE_CODES.has(e.code)) return true;
    if (/^(08|53)/.test(e.code) || ["57P01", "57P02", "57P03"].includes(e.code)) return true;
  }
  if (typeof e.message === "string") {
    const m = e.message.toLowerCase();
    if (INFRA_PG_MESSAGES.some((t) => m.includes(t))) return true;
  }
  // `AggregateError` do Node (ECONNREFUSED em IPv4+IPv6): infra só se TODOS os filhos forem infra.
  if (Array.isArray(e.errors) && e.errors.length > 0) return e.errors.every(isDbInfraError);
  return false;
}

/**
 * LOTE13 (decisão da gestão, 31/12/2026): com bloqueio em vigor, a ÚNICA gravação que passa é a
 * chave da API do CMSaaS, porque sem ela uma chave revogada nunca traria a licença que solta. Só
 * `PUT` e só o caminho exato. Quem grava continua sendo o administrador (`OrgAdminGuard`), e
 * gravar não solta nada: o bloqueio só cai com licença assinada mais nova (`license-accept.ts`).
 */
const ROTA_DA_CHAVE_DO_CMSAAS = "/api/platform-operations/credential";

const PRESALES_INBOUND = "/api/external/presales/v1";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matchesAny(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Nunca bloqueadas, em NENHUM `block_mode`: login/sessão, a leitura do status da licença, o
 * gatilho de heartbeat (é o que o CMSaaS precisa para que uma reversão chegue ao CMCRM) e o
 * health check (orquestração depende dele, não de licença).
 *
 * `/api/external/presales/v1` NÃO está aqui (S-INT-02, 07/12/2026): o par cai junto no
 * `full_lockout` (D-INT-SUSPENSAO) e segue em `read_only`. A recusa é 503 + `Retry-After`, nunca
 * 403: o CMPCP descarta 4xx e só repete 5xx (`crmOutbox.ts`), então um 403 perderia os eventos
 * do bloqueio e um 503 os mantém na fila até a licença voltar. O corpo é o do contrato
 * (`{error, message}`), escrito pelo `AllExceptionsFilter` para esse prefixo.
 *
 * F3 do CMIaM (19/11/2026): `/api/external/cmiam` é a porta de MÁQUINA do CMIaM (corpo de erro
 * do contrato, mesmo raciocínio acima; a lista de rotas permitidas com a licença suspensa é
 * aplicada DENTRO do módulo, doc 03 §4) e `/api/auth/cmiam` é o login único (`start`/`callback`/
 * `logout`/`backchannel-logout`). Só a primeira não basta: as duas são POST e seriam barradas em
 * `read_only`, enquanto `/api/auth/login` já é isento.
 */
const ALWAYS_ALLOWED: readonly string[] = [
  "/api/health",
  "/api/auth/login",
  "/api/auth/refresh",
  "/api/auth/logout",
  "/api/auth/password-policy",
  "/api/platform-operations/status",
  "/api/platform-operations/marca-publica",
  "/api/platform-operations/force-heartbeat",
  "/api/external/cmiam",
  "/api/auth/cmiam",
];

/**
 * D-PROXY-IA-SUSPENSA / D-INT-SUSPENSAO (dono, 08/11/2026): em `read_only` a IA e o par com o
 * PreSales continuam — só a "escrita de negócio" do usuário é negada. Só exime da negação de
 * ESCRITA; em `full_lockout` nada aqui escapa, porque nenhum destes prefixos está em
 * `ALWAYS_ALLOWED`.
 */
const READ_ONLY_EXEMPT: readonly string[] = [
  "/api/ai",
  "/api/ai-actions",
  "/api/ai-knowledge",
  "/api/ai-memory",
  "/api/ai-runs",
  "/api/ai-analysis",
  "/api/copilot",
  "/api/presales",
];

/**
 * Dentro de `/api/ai` (que `READ_ONLY_EXEMPT` libera): a CONFIGURAÇÃO da IA (decisão do dono,
 * 06/12/2026, S-CRM-08). Em `read_only` fica só a execução da IA e o par com o PreSales; mudar
 * liga/desliga, orçamento, chave própria, configuração de agente e promoção de autonomia é
 * administração do produto e é negado como qualquer outra escrita de negócio. Só a escrita: o
 * GET segue passando. Nenhum destes caminhos é chamado pelo worker (`ai/autonomy/internal/*`
 * é outra rota e usa `WorkerSecretGuard`).
 */
const AI_CONFIG_ROUTES: readonly RegExp[] = [
  /^\/api\/ai\/org-settings(\/|$)/,
  /^\/api\/ai\/agents\/[^/]+\/settings(\/|$)/,
  /^\/api\/ai\/autonomy\/promotions(\/|$)/,
];

/**
 * Dentro de `/api/ai` (que `READ_ONLY_EXEMPT` libera): a exceção da exceção. Aqui a IA está
 * executando, sozinha, a mesma escrita que um usuário faria à mão — o "job que escreve por
 * conta do usuário" que D-PROXY-IA-SUSPENSA manda seguir a regra geral, nunca a de "a IA
 * continua". Cobre o caminho humano (`POST .../automatic-executions`, `OrgAdminGuard`) e o
 * gatilho real do worker (`POST .../internal/automatic-executions`, `WorkerSecretGuard`) —
 * este guard roda ANTES dos dois, do mesmo jeito que já roda antes do `JwtAuthGuard`.
 */
const AUTOMATIC_EXECUTION_ROUTES: readonly string[] = [
  "/api/ai/autonomy/automatic-executions",
  "/api/ai/autonomy/internal/automatic-executions",
];

/**
 * QA E2E 08/11/2026 (INT-022/INT-023): `block_mode` da licença era só ARMAZENADO e EXIBIDO
 * (`PlatformOperationsService.getStatus`) — nenhum guard/interceptor recusava nada a partir
 * dele. Uma suspensão "Somente Leitura" ou "Bloqueio Total" decidida no CMSaaS nunca chegava a
 * valer no CMCRM: o sistema seguia aceitando escrita (Somente Leitura) ou operando por completo
 * (Bloqueio Total) como se nada tivesse mudado.
 *
 * `APP_GUARD` (app.module.ts), pelo mesmo motivo do `GlobalRateLimitGuard`: precisa valer em
 * toda rota por default, sem depender de alguém lembrar de anotar cada controller novo — e roda
 * ANTES de `JwtAuthGuard`/`WorkerSecretGuard`, pela mesma ordem de registro.
 *
 * D-LICENCA-FONTE (dono, 08/11/2026) é sobre o STATUS exibido (`deriveLicenseStatus`, no
 * service); este guard lê outra coisa — `block_mode` —, que vale até chegar licença assinada mais
 * nova que o solte (LOTE11, ver `license-block-mode.ts`).
 *
 * A consulta em si (`getEffectiveBlockMode`) mora em `license-block-mode.ts` e não aqui: Item A
 * do QA (08/11/2026) fechou a lacuna de `POST /ai/agents/:agentKey/run` escapando do bloqueio
 * via promoção automática fazendo `AiAutomaticActionService.resolveExecutionMode` consultar a
 * MESMA função — ter dois lugares computando "a licença está bloqueando" é o defeito que isto
 * evita (ver docblock de `autonomy-api-client.ts` sobre duas noções de "automático").
 */
@Injectable()
export class LicenseEnforcementGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Último `block_mode` lido COM SUCESSO. Nunca guarda o resultado de uma falha. */
  private cached: { mode: BlockMode | null; fetchedAt: number } | null = null;
  private failedUntil = 0;
  /** A última falha foi de infra? Vale também durante a espera de `FAILED_RETRY_MS`. */
  private failedInfra = false;

  /**
   * FAIL-CLOSED (S-CRM-08, SEGINFO). Erro de leitura NÃO é "licença livre": o `null` nunca vai
   * para o cache. Com um valor bom de até `STALE_GOOD_MS` atrás E erro de INFRA (`isDbInfraError`),
   * ele segue valendo (um banco oscilando não derruba a API por completo); sem ele, ou com erro
   * que não seja de infra, devolve `"unavailable"` e o guard nega com 503. Depois de uma falha,
   * só volta ao banco após `FAILED_RETRY_MS`.
   *
   * `cached` vive SÓ nesta instância, na memória do processo: nunca em arquivo, cache
   * compartilhado ou cookie. Processo que sobe com o banco fora não tem nada e começa negando.
   */
  private async getEffectiveBlockMode(): Promise<BlockMode | null | "unavailable"> {
    const now = Date.now();
    if (this.cached && now - this.cached.fetchedAt < CACHE_TTL_MS) return this.cached.mode;

    if (now >= this.failedUntil) {
      try {
        const mode = await queryEffectiveBlockMode(this.db);
        this.cached = { mode, fetchedAt: now };
        return mode;
      } catch (err) {
        this.failedUntil = now + FAILED_RETRY_MS;
        this.failedInfra = isDbInfraError(err);
      }
    }

    if (this.failedInfra && this.cached && now - this.cached.fetchedAt < STALE_GOOD_MS)
      return this.cached.mode;
    return "unavailable";
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const path = (request.url ?? "").split("?")[0] ?? "";

    if (matchesAny(path, ALWAYS_ALLOWED)) return true;

    const mode = await this.getEffectiveBlockMode();
    const machine = matchesAny(path, [PRESALES_INBOUND]);

    if (mode === "unavailable") {
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: "LICENSE_CHECK_UNAVAILABLE",
          error: "license_check_unavailable",
          message: "não foi possível verificar a licença — tente novamente em instantes",
          retryAfterSeconds: FAILED_RETRY_MS / 1000,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!mode) return true;
    if (request.method === "PUT" && path === ROTA_DA_CHAVE_DO_CMSAAS) return true;

    if (mode === "full_lockout" && machine) {
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: "LICENSE_FULL_LOCKOUT",
          error: "license_full_lockout",
          message: "instalação em bloqueio total pelo CMSaaS — o evento fica na fila do remetente",
          retryAfterSeconds: MACHINE_RETRY_AFTER_S,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (mode === "full_lockout") {
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          code: "LICENSE_FULL_LOCKOUT",
          message: "instalação em bloqueio total pelo CMSaaS — acesso suspenso",
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // read_only: só a escrita é negada.
    if (!WRITE_METHODS.has(request.method ?? "GET")) return true;

    if (AI_CONFIG_ROUTES.some((re) => re.test(path))) {
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          code: "LICENSE_READ_ONLY",
          message: "instalação em somente leitura pelo CMSaaS — configuração da IA negada",
        },
        HttpStatus.FORBIDDEN,
      );
    }
    if (matchesAny(path, AUTOMATIC_EXECUTION_ROUTES)) {
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          code: "LICENSE_READ_ONLY",
          message: "instalação em somente leitura pelo CMSaaS — execução automática da IA negada",
        },
        HttpStatus.FORBIDDEN,
      );
    }
    if (machine || matchesAny(path, READ_ONLY_EXEMPT)) return true;

    throw new HttpException(
      {
        statusCode: HttpStatus.FORBIDDEN,
        code: "LICENSE_READ_ONLY",
        message: "instalação em somente leitura pelo CMSaaS — escrita negada",
      },
      HttpStatus.FORBIDDEN,
    );
  }
}
