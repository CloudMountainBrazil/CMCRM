import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { SessionTokenService } from "../auth/session-token.service.js";
import { RateLimitBucketStore } from "./rate-limit-bucket-store.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A10) — **rate limit global de API**,
 * que simplesmente não existia.
 *
 * Antes desta fase havia dois guards ad-hoc, cada um protegendo uma única rota
 * (`cnpj-enrichment/simple-rate-limit.guard.ts` e `copilot/copilot-rate-limit.guard.ts`) — todo o
 * resto da API era ilimitado. O §4.3 item 7 registra a consequência concreta: a exportação de
 * tenant é síncrona e carrega o tenant inteiro em memória, e *"o rate limit global que faltava para
 * conter o abuso já está no escopo da Fase 3"*. É este.
 *
 ### Escopo deste guard
 * Só a cota **normal**, generosa, dimensionada para a interface (default 600/min) — a UI faz
 * dezenas de chamadas por tela. A cota **pesada** (rotas que custam caro por requisição) mora em
 * `HeavyQuotaService`, chamada de dentro do handler, onde o usuário já está autenticado e a cota
 * pode ser por pessoa em vez de por IP.
 *
 * ### Identidade da cota (18/12/2026, decisão do dono 17/12): POR USUÁRIO, com teto por IP só contra abuso
 * Medição da QUALITY (MED-17-12): ~0,26 req/s por usuário; com 600/min POR IP, 35–38 usuários
 * atrás do mesmo NAT já batiam no limite. Agora, na ordem:
 *
 *  1. **Rota autenticada** (bearer com assinatura VÁLIDA, fora de `/api/auth/*`): balde por
 *     `organização + usuário` — `RATE_LIMIT_USER_PER_MINUTE` (padrão 600, o mesmo número que antes
 *     valia por IP; ~37× a média medida), na janela de `platform_settings`.
 *  2. **Teto por IP, ALTO e só contra abuso**, somado ao anterior para TODA requisição:
 *     `RATE_LIMIT_IP_CEILING_PER_MINUTE` (padrão 12000 = 200 usuários × 60/min; a média medida de
 *     200 usuários é ~3200/min).
 *  3. **Sem usuário** (sem bearer, bearer inválido/expirado/forjado, e TODA rota `/api/auth/*`:
 *     login, refresh, recuperação de senha): balde por IP com o limite de `platform_settings` (600),
 *     como antes. O limite por usuário NÃO abre porta para força bruta: um token só vira chave de
 *     balde depois de a assinatura ser verificada (`SessionTokenService.verify`, sem banco) — um
 *     token inventado não ganha balde novo, cai no balde do IP. O `/api/auth/*` ignora o bearer de
 *     propósito: login nunca ganha cota por usuário (e tem ainda o `LoginRateLimitGuard`).
 *  4. **Máquina/integração**: `/api/external/cmiam` e `/api/auth/cmiam` seguem em balde próprio por
 *     IP (abaixo); o limite por `kid` do CMIaM é do verificador (`CmiamMachineLimits`, depois da
 *     assinatura). `/api/external/presales` e webhooks não têm usuário: caem no balde do IP, e o
 *     PreSales ainda tem o limite do par de chaves (`pair-key-verifier`).
 *
 * `authClaims` continua vazio aqui (este guard roda antes do `JwtAuthGuard`), por isso a
 * verificação da assinatura é feita neste guard — nunca se lê o `sub` sem validar. Se a assinatura
 * for válida mas a sessão estiver revogada, o `JwtAuthGuard` responde 401 logo em seguida; o balde
 * criado é de um usuário real e some na poda.
 *
 * `request.ip` só é o IP do cliente de verdade com `TRUSTED_PROXIES` configurado atrás do nginx
 * (ver `main.ts`); sem isso todo mundo cai no IP do proxy e o teto por IP passa a ser da
 * instalação inteira.
 *
 * Consequência que continua aceita: a cota PESADA mora em `HeavyQuotaService` (por usuário).
 *
 * ### Por que em memória, e qual é o limite disso
 * O contador vive no processo. Numa instalação de instância única — que é o desenho atual do CMCRM
 * — isso é exato. Com mais de uma réplica, cada uma passa a ter sua própria cota, então o teto
 * efetivo é `réplicas × limite`. Está registrado como pendência: o contador precisa migrar para
 * Redis/Postgres antes de a instalação escalar horizontalmente. Um limite aproximado hoje é
 * estritamente melhor que nenhum limite, mas não é o mesmo que um limite distribuído.
 *
 * A configuração é lida de `platform_settings` (migration 0041) — da INSTALAÇÃO, não do tenant, de
 * propósito: um tenant não deve poder afrouxar a própria cota.
 */

export const HEAVY_ROUTE_METADATA = "cmcrm:heavy-route";

/**
 * F3 do CMIaM (19/11/2026): a porta de máquina (`/api/external/cmiam`) e o login único
 * (`/api/auth/cmiam`) têm LIMITE PRÓPRIO, em baldes separados da cota normal de 600/min:
 *
 *  - o CMIaM chama em rajada (fila de reenvio, reconciliação) e não pode ser sufocado pelo tráfego
 *    da interface que sai do mesmo NAT, nem sufocá-lo;
 *  - um laço de `start`/`callback` não pode esgotar a cota da tela de quem está logado.
 *
 * É o "limite por IP" do passo 1 da ordem de validação do doc 03 §3. O limite POR `kid` (passo 9)
 * é do verificador, onda seguinte. Valem as mesmas ressalvas do resto deste guard: em memória, por
 * processo, e a chave é `request.ip` — que só é o IP do cliente de verdade com `TRUSTED_PROXIES`
 * configurado atrás do nginx (ver `main.ts`). `CMIAM_*_RATE_LIMIT_PER_MINUTE` ajusta cada um.
 */
const CMIAM_PREFIXES = [
  {
    prefix: "/api/external/cmiam",
    bucket: "cmiam-machine",
    envName: "CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE",
    fallback: 300,
  },
  {
    prefix: "/api/auth/cmiam",
    bucket: "cmiam-auth",
    envName: "CMIAM_AUTH_RATE_LIMIT_PER_MINUTE",
    fallback: 120,
  },
] as const;

function cmiamLimitFor(path: string) {
  const hit = CMIAM_PREFIXES.find((p) => path === p.prefix || path.startsWith(`${p.prefix}/`));
  if (!hit) return null;
  const configured = Number(process.env[hit.envName]);
  return {
    bucket: hit.bucket,
    max: Number.isInteger(configured) && configured > 0 ? configured : hit.fallback,
  };
}

interface CachedSettings {
  enabled: boolean;
  windowSeconds: number;
  maxRequests: number;
  heavyWindowSeconds: number;
  heavyMaxRequests: number;
  fetchedAt: number;
}

function positiveInt(name: string, fallback: number): number {
  const configured = Number(process.env[name]);
  return Number.isInteger(configured) && configured > 0 ? configured : fallback;
}

/** Rotas de autenticação: sempre por IP, mesmo com bearer (login não ganha cota por usuário). */
function isAuthRoute(path: string): boolean {
  return path === "/api/auth" || path.startsWith("/api/auth/");
}

/** Teto defensivo no tamanho do bearer antes de gastar CPU verificando. */
const MAX_BEARER_LENGTH = 4096;
const DEFAULT_USER_PER_MINUTE = 600;
const DEFAULT_IP_CEILING_PER_MINUTE = 12_000;

/** A configuração muda raramente; reler a cada request seria uma consulta por chamada de API. */
const SETTINGS_TTL_MS = 30_000;

@Injectable()
export class GlobalRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();
  private settings: CachedSettings | null = null;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Optional() @Inject(SessionTokenService) private readonly sessionTokens?: SessionTokenService,
  ) {
    // Sem o serviço o guard degrada para "tudo por IP" (direção segura, mas silenciosa): avisa.
    if (!sessionTokens) {
      new Logger(GlobalRateLimitGuard.name).warn(
        "SessionTokenService ausente: rate limit por usuário desligado, tudo por IP",
      );
    }
  }

  /**
   * Identidade `organização:usuário` só de bearer com assinatura válida; qualquer falha devolve
   * `null` e a requisição segue como anônima (por IP). Nunca lança.
   */
  private async authenticatedIdentity(request: FastifyRequest): Promise<string | null> {
    if (!this.sessionTokens) return null;
    const header = request.headers?.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
    const token = header.slice("Bearer ".length);
    if (token.length === 0 || token.length > MAX_BEARER_LENGTH) return null;
    try {
      const claims = await this.sessionTokens.verify(token);
      const organizationId = this.sessionTokens.extractOrganizationId(claims);
      return claims.sub ? `${organizationId}:${claims.sub}` : null;
    } catch {
      return null;
    }
  }

  private async loadSettings(): Promise<CachedSettings> {
    const now = Date.now();
    if (this.settings && now - this.settings.fetchedAt < SETTINGS_TTL_MS) return this.settings;

    try {
      const row = await this.db
        .selectFrom("platform_settings")
        .select([
          "rate_limit_enabled as enabled",
          "rate_limit_window_seconds as windowSeconds",
          "rate_limit_max_requests as maxRequests",
          "rate_limit_heavy_window_seconds as heavyWindowSeconds",
          "rate_limit_heavy_max_requests as heavyMaxRequests",
        ])
        .executeTakeFirst();
      this.settings = {
        enabled: row?.enabled ?? true,
        windowSeconds: Number(row?.windowSeconds ?? 60),
        maxRequests: Number(row?.maxRequests ?? 600),
        heavyWindowSeconds: Number(row?.heavyWindowSeconds ?? 300),
        heavyMaxRequests: Number(row?.heavyMaxRequests ?? 5),
        fetchedAt: now,
      };
    } catch {
      /**
       * Falha ao ler a configuração **não** derruba a API nem abre a porta: cai nos defaults, que
       * são os mesmos da migration. Um guard de rate limit que rejeita tudo quando o banco oscila
       * transforma um problema de leitura de configuração numa indisponibilidade total.
       */
      this.settings = {
        enabled: true,
        windowSeconds: 60,
        maxRequests: 600,
        heavyWindowSeconds: 300,
        heavyMaxRequests: 5,
        fetchedAt: now,
      };
    }
    return this.settings;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const settings = await this.loadSettings();
    if (settings.enabled) {
      const request = context.switchToHttp().getRequest<FastifyRequest>();

      const windowSeconds = settings.windowSeconds;
      const maxRequests = settings.maxRequests;

      // Rotas do CMIaM: balde e limite próprios, e NÃO consomem a cota normal (ver acima).
      const cmiam = cmiamLimitFor((request.url ?? "").split("?")[0] ?? "");
      if (cmiam) {
        this.store.consume(
          `${cmiam.bucket}:${request.ip ?? "desconhecido"}`,
          windowSeconds * 1000,
          cmiam.max,
          `limite de requisições atingido (${cmiam.max} a cada ${windowSeconds}s)`,
        );
        return true;
      }

      const windowMs = windowSeconds * 1000;
      const ip = request.ip ?? "desconhecido";
      const path = (request.url ?? "").split("?")[0] ?? "";

      const identity = isAuthRoute(path) ? null : await this.authenticatedIdentity(request);
      if (identity) {
        // Por usuário: 40 pessoas atrás do mesmo NAT têm 40 baldes, não um.
        const userMax = positiveInt("RATE_LIMIT_USER_PER_MINUTE", DEFAULT_USER_PER_MINUTE);
        this.store.consume(
          `user:${identity}`,
          windowMs,
          userMax,
          `limite de requisições por usuário atingido (${userMax} a cada ${windowSeconds}s)`,
        );
      } else {
        // Sem usuário verificado: por IP, limite da instalação (600 por padrão), como sempre foi.
        this.store.consume(
          `normal:${ip}`,
          windowMs,
          maxRequests,
          `limite de requisições atingido (${maxRequests} a cada ${windowSeconds}s)`,
        );
      }

      // Teto alto por IP, só contra abuso (somado a qualquer um dos dois acima).
      const ceiling = positiveInt(
        "RATE_LIMIT_IP_CEILING_PER_MINUTE",
        DEFAULT_IP_CEILING_PER_MINUTE,
      );
      this.store.consume(
        `ip-ceiling:${ip}`,
        windowMs,
        ceiling,
        `limite de requisições deste endereço atingido (${ceiling} a cada ${windowSeconds}s)`,
      );
    }
    return true;
  }
}
