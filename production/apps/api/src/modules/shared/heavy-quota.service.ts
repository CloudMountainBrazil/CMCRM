import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / A10) — cota das rotas **pesadas**, separada do
 * `GlobalRateLimitGuard` por causa de um achado da revisão de segurança desta fase.
 *
 * ### Por que não é um guard
 * A versão anterior aplicava a cota pesada dentro do `GlobalRateLimitGuard`, que é `APP_GUARD` e
 * portanto roda **antes** do `JwtAuthGuard`. Consequência medida na revisão: um cliente **sem
 * token** consumia a cota pesada (a sequência observada foi `401 401 401 401 401 429 429 429` — o
 * 429 chegando antes do 401 prova que o limiter decidiu primeiro), negando `GET /privacy/export`
 * para os administradores que saíssem pelo mesmo IP. E, rodando antes da autenticação, a cota só
 * podia ser por IP.
 *
 * Chamado de dentro do handler, este serviço roda **depois** da autenticação: a cota é por USUÁRIO,
 * requisição não autenticada nunca a consome, e uma pessoa não afeta a de outra atrás do mesmo NAT.
 *
 * ### Limite conhecido
 * O contador vive no processo, igual ao do guard: com mais de uma réplica o teto efetivo passa a ser
 * `réplicas × limite`. Registrado como pendência — precisa de Redis/Postgres antes de escalar
 * horizontalmente.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const SETTINGS_TTL_MS = 30_000;

@Injectable()
export class HeavyQuotaService {
  private readonly buckets = new Map<string, Bucket>();
  private settings: { windowSeconds: number; maxRequests: number; fetchedAt: number } | null = null;

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async loadSettings() {
    const now = Date.now();
    if (this.settings && now - this.settings.fetchedAt < SETTINGS_TTL_MS) return this.settings;
    try {
      const row = await this.db
        .selectFrom("platform_settings")
        .select([
          "rate_limit_heavy_window_seconds as windowSeconds",
          "rate_limit_heavy_max_requests as maxRequests",
        ])
        .executeTakeFirst();
      this.settings = {
        windowSeconds: Number(row?.windowSeconds ?? 300),
        maxRequests: Number(row?.maxRequests ?? 5),
        fetchedAt: now,
      };
    } catch {
      // Mesma postura do guard: cai nos defaults da migration, aplicando o limite — nunca abrindo.
      this.settings = { windowSeconds: 300, maxRequests: 5, fetchedAt: now };
    }
    return this.settings;
  }

  /**
   * Consome uma unidade da cota pesada de `identity` (o id do usuário autenticado) e lança 429 com
   * `retryAfterSeconds` quando estoura. Chame no INÍCIO do handler, antes de gastar recurso.
   */
  async consume(identity: string, label: string): Promise<void> {
    const settings = await this.loadSettings();
    const now = Date.now();

    if (this.buckets.size >= 5_000) {
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt <= now) this.buckets.delete(key);
      }
    }

    const key = `${label}:${identity}`;
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + settings.windowSeconds * 1000 });
      return;
    }

    bucket.count += 1;
    if (bucket.count > settings.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message:
            `limite de operações pesadas atingido (${settings.maxRequests} a cada ` +
            `${settings.windowSeconds}s) — tente novamente em ${retryAfterSeconds}s`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
