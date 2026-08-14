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
 * ### Identidade da cota: é o IP, e isso é uma limitação real
 * **Achado da revisão de segurança desta fase, medido:** como este guard é `APP_GUARD`, ele roda
 * ANTES de todo guard de rota — inclusive do `JwtAuthGuard`, que é quem popula `request.authClaims`.
 * Logo `authClaims` está **sempre** vazio aqui e a cota é sempre por IP. A versão anterior deste
 * arquivo afirmava fazer cota por usuário; não fazia, e o teste unitário injetava `authClaims` à
 * mão, validando um comportamento que o wiring real nunca produziu.
 *
 * Não tentamos ler o `sub` do bearer aqui: sem validar a assinatura, o `sub` é forjável, e usá-lo
 * como chave de balde daria a um atacante um balde novo por token inventado — evasão trivial.
 * Validar a assinatura dentro do limiter duplicaria a autenticação.
 *
 * Consequência aceita: uma empresa atrás de um NAT compartilha a cota normal. Consequência NÃO
 * aceita, e por isso corrigida: um cliente **não autenticado** conseguia esgotar a cota de rota
 * pesada e negar `GET /privacy/export` para os administradores que saíssem pelo mesmo IP. A cota
 * pesada saiu deste guard e passou a ser verificada DEPOIS da autenticação, por usuário — ver
 * `HeavyQuotaService`.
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

interface Bucket {
  count: number;
  /** Epoch ms em que a janela atual expira. */
  resetAt: number;
}

interface CachedSettings {
  enabled: boolean;
  windowSeconds: number;
  maxRequests: number;
  heavyWindowSeconds: number;
  heavyMaxRequests: number;
  fetchedAt: number;
}

/** A configuração muda raramente; reler a cada request seria uma consulta por chamada de API. */
const SETTINGS_TTL_MS = 30_000;

@Injectable()
export class GlobalRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();
  private settings: CachedSettings | null = null;

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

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

  /** Remove janelas expiradas — sem isto o mapa cresce por identidade vista, para sempre. */
  private evictExpired(now: number): void {
    if (this.buckets.size < 5_000) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const settings = await this.loadSettings();
    if (!settings.enabled) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();

    const windowSeconds = settings.windowSeconds;
    const maxRequests = settings.maxRequests;

    // Ver a nota de "Identidade da cota" no topo: aqui só existe o IP, porque este guard roda antes
    // da autenticação. `request.ip` é o peer do socket — `trustProxy` NÃO está ativado no
    // `FastifyAdapter`, então `X-Forwarded-For` não forja esta chave.
    const key = `normal:${request.ip ?? "desconhecido"}`;

    const now = Date.now();
    this.evictExpired(now);

    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return true;
    }

    bucket.count += 1;
    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      /**
       * `Retry-After` é o que permite a um cliente bem-comportado esperar em vez de insistir — e é
       * o que a UI usa para não entrar em laço de retry apertado.
       */
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `limite de requisições atingido (${maxRequests} a cada ${windowSeconds}s) — tente novamente em ${retryAfterSeconds}s`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
