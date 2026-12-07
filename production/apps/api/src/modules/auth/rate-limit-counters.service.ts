import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { createHash, randomInt } from "node:crypto";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * CRM-D (S-CRM-05, S-DLT-01; decisão do dono, 06/12/2026) — contadores de limite no BANCO, atômicos
 * e compartilhados entre processos (mesmo padrão do `authFailIp` do CMSaaS). Antes, login e refresh
 * contavam num `Map` por processo: com duas réplicas o teto dobrava, e o login contava sucesso e
 * falha na mesma janela de 1 minuto.
 *
 * Limites de login (dono): 5 FALHAS por conta e 20 por IP em 15 min, resposta 429 com `Retry-After`,
 * sem bloqueio permanente (a janela vence sozinha). A conta é identificada pelo hash do e-mail
 * digitado, exista ele ou não: o 429 é idêntico, então não enumera usuário.
 */
export const LOGIN_FAIL_WINDOW_MS = 15 * 60_000;
export const LOGIN_FAIL_MAX_POR_CONTA = 5;
export const LOGIN_FAIL_MAX_POR_IP = 20;
export const SCOPE_LOGIN_FAIL_CONTA = "login_fail_account";
export const SCOPE_LOGIN_FAIL_IP = "login_fail_ip";
export const SCOPE_REFRESH_IP = "refresh_ip";
export const SCOPE_REFRESH_TOKEN = "refresh_token";

/** Linhas vencidas há mais que isto são apagadas (nenhuma janela passa de 15 min). */
const RETENCAO_MS = 24 * 3_600_000;

export function hashChave(valor: string): string {
  return createHash("sha256").update(valor).digest("hex");
}

export interface EstadoDoContador {
  count: number;
  /** Segundos até a janela vencer (0 quando não há janela aberta). */
  retryAfterSeconds: number;
}

/** 429 com o corpo da casa; o `Retry-After` vai no cabeçalho, posto por quem tem a resposta. */
export function tooManyRequests(message: string, retryAfterSeconds: number): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: `${message} — tente novamente em ${retryAfterSeconds}s`,
      retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

@Injectable()
export class RateLimitCountersService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Conta UMA ocorrência em (scope, key), reabrindo a janela se venceu. Atômico. */
  async hit(scope: string, key: string, windowMs: number): Promise<EstadoDoContador> {
    const segundos = windowMs / 1000;
    const res = await sql<{ count: number; ttl: number }>`
      insert into rate_limit_counters as c (scope, key, window_start, count)
      values (${scope}, ${key}, now(), 1)
      on conflict (scope, key) do update set
        count = case when c.window_start <= now() - make_interval(secs => ${segundos}::float8)
                     then 1 else c.count + 1 end,
        window_start = case when c.window_start <= now() - make_interval(secs => ${segundos}::float8)
                            then now() else c.window_start end
      returning c.count,
        greatest(1, ceil(extract(epoch from (c.window_start + make_interval(secs => ${segundos}::float8) - now()))))::int as ttl
    `.execute(this.db);
    const linha = res.rows[0]!;
    this.podarAsVezes();
    return { count: linha.count, retryAfterSeconds: linha.ttl };
  }

  /** Lê sem contar. Janela vencida = 0. */
  async peek(scope: string, key: string, windowMs: number): Promise<EstadoDoContador> {
    const segundos = windowMs / 1000;
    const res = await sql<{ count: number; ttl: number }>`
      select count,
        greatest(1, ceil(extract(epoch from (window_start + make_interval(secs => ${segundos}::float8) - now()))))::int as ttl
      from rate_limit_counters
      where scope = ${scope} and key = ${key}
        and window_start > now() - make_interval(secs => ${segundos}::float8)
    `.execute(this.db);
    const linha = res.rows[0];
    return linha
      ? { count: linha.count, retryAfterSeconds: linha.ttl }
      : { count: 0, retryAfterSeconds: 0 };
  }

  async reset(scope: string, key: string): Promise<void> {
    await sql`delete from rate_limit_counters where scope = ${scope} and key = ${key}`.execute(
      this.db,
    );
  }

  /** Falha de login: conta na conta (hash do e-mail) e no IP. Chamado só em credencial recusada. */
  async registrarFalhaDeLogin(email: string, ip: string | null | undefined): Promise<void> {
    if (email) await this.hit(SCOPE_LOGIN_FAIL_CONTA, hashChave(email), LOGIN_FAIL_WINDOW_MS);
    if (ip) await this.hit(SCOPE_LOGIN_FAIL_IP, ip, LOGIN_FAIL_WINDOW_MS);
  }

  /** Login certo zera a CONTA. O IP não: um acerto não apaga as falhas que o IP já provocou. */
  async zerarContaDeLogin(email: string): Promise<void> {
    if (email) await this.reset(SCOPE_LOGIN_FAIL_CONTA, hashChave(email));
  }

  /**
   * Antes da senha: devolve os segundos de espera se a conta OU o IP já estouraram, senão 0.
   * Mesmo resultado para e-mail inexistente (a chave é o hash do que foi digitado).
   */
  async esperaDeLogin(email: string | null, ip: string | null | undefined): Promise<number> {
    const vazio: EstadoDoContador = { count: 0, retryAfterSeconds: 0 };
    const [conta, porIp] = await Promise.all([
      email
        ? this.peek(SCOPE_LOGIN_FAIL_CONTA, hashChave(email), LOGIN_FAIL_WINDOW_MS)
        : Promise.resolve(vazio),
      ip ? this.peek(SCOPE_LOGIN_FAIL_IP, ip, LOGIN_FAIL_WINDOW_MS) : Promise.resolve(vazio),
    ]);
    const esperas: number[] = [];
    if (conta.count >= LOGIN_FAIL_MAX_POR_CONTA) esperas.push(conta.retryAfterSeconds);
    if (porIp.count >= LOGIN_FAIL_MAX_POR_IP) esperas.push(porIp.retryAfterSeconds);
    return esperas.length ? Math.max(...esperas) : 0;
  }

  private podarAsVezes(): void {
    if (randomInt(100) !== 0) return;
    void sql`delete from rate_limit_counters where window_start < now() - make_interval(secs => ${RETENCAO_MS / 1000}::float8)`
      .execute(this.db)
      .catch(() => undefined);
  }
}
