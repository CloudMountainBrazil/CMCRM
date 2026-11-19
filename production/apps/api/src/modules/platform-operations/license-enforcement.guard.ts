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

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matchesAny(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Nunca bloqueadas, em NENHUM `block_mode`: login/sessão, a leitura do status da licença, o
 * gatilho de heartbeat (é o que o CMSaaS precisa para que uma reversão chegue ao CMCRM) e o
 * health check (orquestração depende dele, não de licença).
 *
 * `/api/external/presales/v1`: webhook de MÁQUINA do PreSales. Já responde sem `JwtAuthGuard` e
 * sem o `AllExceptionsFilter` global, com corpo de erro do CONTRATO (`{error, message,
 * details}`) — ver o cabeçalho de `PresalesInboundController`. Um 403 no formato deste guard
 * quebraria esse contrato; por isso a rota fica inteiramente fora do enforcement aqui, pelo
 * mesmo motivo arquitetural que já a tira de todo guard global.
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
  "/api/external/presales/v1",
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
 * service); este guard lê outra coisa — `block_mode` — e só quando a licença que o acompanha
 * está VERIFICADA e EM VIGOR. Um `block_mode` escrito num heartbeat antigo, com a licença já
 * vencida ou sem verificar desde então, não é enforced: é dado stale demais para confiar no
 * valor de bloqueio que carrega.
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

  private cached: { mode: BlockMode | null; fetchedAt: number } | null = null;

  private async getEffectiveBlockMode(): Promise<BlockMode | null> {
    const now = Date.now();
    if (this.cached && now - this.cached.fetchedAt < CACHE_TTL_MS) return this.cached.mode;

    // Falha ao ler o bloqueio não derruba a API nem abre a porta de propósito para tudo: fica
    // sem enforcement até a próxima leitura (TTL abaixo) — mesma troca que `GlobalRateLimitGuard`
    // já faz para `platform_settings`. Um banco oscilando não pode virar indisponibilidade total
    // do produto.
    const mode = await queryEffectiveBlockMode(this.db).catch(() => null);

    this.cached = { mode, fetchedAt: now };
    return mode;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const path = (request.url ?? "").split("?")[0] ?? "";

    if (matchesAny(path, ALWAYS_ALLOWED)) return true;

    const mode = await this.getEffectiveBlockMode();
    if (!mode) return true;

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
    if (matchesAny(path, READ_ONLY_EXEMPT)) return true;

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
