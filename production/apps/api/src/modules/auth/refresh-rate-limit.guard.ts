import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  RateLimitCountersService,
  SCOPE_REFRESH_IP,
  SCOPE_REFRESH_TOKEN,
  hashChave,
  tooManyRequests,
} from "./rate-limit-counters.service.js";

/**
 * AUD6 (03/12/2026) — teto de tentativas em `POST /auth/refresh`; CRM-D (S-DLT-01) tirou os
 * contadores da memória do processo: vivem em `rate_limit_counters`, atômicos e compartilhados
 * entre réplicas.
 *
 * A rota é pública por natureza (o token vai no corpo) e, ao ver um refresh token JÁ ROTACIONADO,
 * `AuthService.refresh` revoga as sessões do usuário e grava `auth.local.refresh_reuse_detected` no
 * `audit_log` do tenant dele. Sem teto, quem tivesse um token antigo (vazado) repetia o pedido sem
 * limite e enchia o ledger de uma organização.
 *
 * Dois baldes: por token (SHA-256; o token em si nunca é gravado), apertado de propósito — depois do
 * primeiro reuso as sessões já caíram e uma segunda apresentação não tem uso legítimo; e por IP,
 * agora 120/min (era 30): atrás de NAT várias pessoas dividem um IP, e o freio que protege o
 * ledger é o do token.
 */
const JANELA_MS = 60_000;
const MAX_POR_IP = 120;
const MAX_POR_TOKEN = 5;

@Injectable()
export class RefreshRateLimitGuard implements CanActivate {
  constructor(
    @Inject(RateLimitCountersService) private readonly contadores: RateLimitCountersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest & { body?: unknown }>();

    const corpo = request.body;
    const token =
      corpo &&
      typeof corpo === "object" &&
      "refreshToken" in corpo &&
      typeof corpo.refreshToken === "string"
        ? corpo.refreshToken
        : null;

    const porIp = await this.contadores.hit(SCOPE_REFRESH_IP, request.ip, JANELA_MS);
    if (porIp.count > MAX_POR_IP) this.recusar(context, "muitas tentativas de renovação", porIp);
    if (token) {
      const porToken = await this.contadores.hit(SCOPE_REFRESH_TOKEN, hashChave(token), JANELA_MS);
      if (porToken.count > MAX_POR_TOKEN) {
        this.recusar(context, "muitas tentativas de renovação para esta sessão", porToken);
      }
    }
    return true;
  }

  private recusar(
    context: ExecutionContext,
    mensagem: string,
    estado: { retryAfterSeconds: number },
  ): never {
    context
      .switchToHttp()
      .getResponse<FastifyReply>()
      ?.header?.("Retry-After", String(estado.retryAfterSeconds));
    throw tooManyRequests(mensagem, estado.retryAfterSeconds);
  }
}
