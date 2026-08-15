import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * Limite real simples por usuário autenticado (`RateLimitBucketStore`, doc 18 §2 Fase 1, item 2 —
 * antes desta consolidação era um `Map` próprio que NUNCA podava, ao contrário do de
 * `SimpleRateLimitGuard`; era o gap real entre as 3 implementações). Achado de revisão de
 * segurança independente (Fase 20): `POST /copilot/conversations/:id/messages` dispara o pipeline
 * real de orçamento/Temporal (`AiAgentsService.run()`) sem nenhum limite de taxa — diferente dos
 * demais agentes (disparo raro/manual em tela de detalhe), o copiloto é o primeiro fluxo pensado
 * para múltiplos turnos rápidos por qualquer usuário comum. Chave por `authClaims.email` (mesma
 * fonte de identidade de `ViewerEmail`), não por IP — o endpoint já é autenticado, várias pessoas
 * podem compartilhar IP (NAT de escritório).
 */
const MAX_MESSAGES_PER_WINDOW = 12;
const WINDOW_MS = 60_000;

@Injectable()
export class CopilotRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & { authClaims?: { email?: string; preferred_username?: string } }
      >();
    const identity =
      request.authClaims?.email ?? request.authClaims?.preferred_username ?? request.ip;
    const key = `copilot:${identity}`;
    this.store.consume(
      key,
      WINDOW_MS,
      MAX_MESSAGES_PER_WINDOW,
      "muitas mensagens ao copiloto em pouco tempo",
    );
    return true;
  }
}
