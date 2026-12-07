import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";
import { RateLimitCountersService, tooManyRequests } from "./rate-limit-counters.service.js";

/**
 * Teto de login em dois níveis.
 *
 * 1. **Limite de FALHAS (CRM-D, S-CRM-05; dono, 06/12/2026)**: 5 falhas por conta e 20 por IP em 15
 *    min, contadas no banco (`RateLimitCountersService`) e compartilhadas entre réplicas. Consultado
 *    ANTES da senha: estourado, a resposta é 429 com `Retry-After` mesmo com a senha certa, até a
 *    janela passar. A chave da conta é o hash do e-mail digitado, exista ou não — mesma resposta,
 *    sem enumerar usuário. Quem grava a falha (e zera no sucesso) é o `AuthService.login`.
 * 2. **Teto de ruído por minuto (F4 do doc 17)**: 20/min por IP e 10/min por e-mail, contando
 *    qualquer tentativa, em memória. Fica como freio de rajada; o limite que vale é o do item 1.
 */
const JANELA_MS = 60_000;
const MAX_POR_IP = 20;
const MAX_POR_EMAIL = 10;

@Injectable()
export class LoginRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  constructor(
    @Inject(RateLimitCountersService) private readonly contadores: RateLimitCountersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest & { body?: unknown }>();

    const corpo = request.body;
    const email =
      corpo && typeof corpo === "object" && "email" in corpo && typeof corpo.email === "string"
        ? corpo.email.trim().toLowerCase()
        : null;

    const espera = await this.contadores.esperaDeLogin(email, request.ip);
    if (espera > 0) {
      context.switchToHttp().getResponse<FastifyReply>()?.header?.("Retry-After", String(espera));
      throw tooManyRequests("muitas tentativas de entrada com falha", espera);
    }

    this.store.consume(
      `login-ip:${request.ip}`,
      JANELA_MS,
      MAX_POR_IP,
      "muitas tentativas de entrada",
    );
    if (email) {
      this.store.consume(
        `login-email:${email}`,
        JANELA_MS,
        MAX_POR_EMAIL,
        "muitas tentativas de entrada para esta conta",
      );
    }
    return true;
  }
}
