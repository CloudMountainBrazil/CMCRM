import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * AUD6 (03/12/2026) — teto de tentativas em `POST /auth/refresh`.
 *
 * A rota é pública por natureza (o token vai no corpo) e, ao ver um refresh token JÁ ROTACIONADO,
 * `AuthService.refresh` revoga as sessões do usuário e grava `auth.local.refresh_reuse_detected` no
 * `audit_log` do tenant dele. Sem teto, quem tivesse um token antigo (vazado) repetia o pedido sem
 * limite e enchia o ledger de uma organização — o mesmo problema que `LoginRateLimitGuard` fecha
 * para `auth.local.login_failed`.
 *
 * Dois baldes, como no login: por IP, e por token (guardado como SHA-256: o token em si nunca fica
 * na memória do limitador). O balde por token é apertado de propósito: depois do primeiro reuso as
 * sessões já caíram, e uma segunda apresentação do mesmo token não tem uso legítimo.
 *
 * Em memória, por processo — mesma limitação dos demais guards (`LoginRateLimitGuard`).
 */
const JANELA_MS = 60_000;
const MAX_POR_IP = 30;
const MAX_POR_TOKEN = 5;

@Injectable()
export class RefreshRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest & { body?: unknown }>();

    this.store.consume(
      `refresh-ip:${request.ip}`,
      JANELA_MS,
      MAX_POR_IP,
      "muitas tentativas de renovação",
    );

    const corpo = request.body;
    const token =
      corpo &&
      typeof corpo === "object" &&
      "refreshToken" in corpo &&
      typeof corpo.refreshToken === "string"
        ? corpo.refreshToken
        : null;
    if (token) {
      const chave = createHash("sha256").update(token).digest("hex");
      this.store.consume(
        `refresh-token:${chave}`,
        JANELA_MS,
        MAX_POR_TOKEN,
        "muitas tentativas de renovação para esta sessão",
      );
    }

    return true;
  }
}
