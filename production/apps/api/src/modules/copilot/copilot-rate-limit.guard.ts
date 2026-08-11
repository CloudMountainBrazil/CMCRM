import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";

/**
 * Limite real simples por usuário autenticado (janela deslizante em memória, mesmo espírito
 * pragmático de `SimpleRateLimitGuard` de `cnpj-enrichment` — single-instance, revisitar com
 * Redis se a instalação virar multi-instância). Achado real de revisão de segurança
 * independente (Fase 20): `POST /copilot/conversations/:id/messages` dispara o pipeline real
 * de orçamento/Temporal (`AiAgentsService.run()`) sem nenhum limite de taxa — diferente dos
 * demais agentes (disparo raro/manual em tela de detalhe), o copiloto é o primeiro fluxo
 * pensado para múltiplos turnos rápidos por qualquer usuário comum. Chave por
 * `authClaims.email` (mesma fonte de identidade de `ViewerEmail`), não por IP — o endpoint já
 * é autenticado, várias pessoas podem compartilhar IP (NAT de escritório).
 */
const MAX_MESSAGES_PER_WINDOW = 12;
const WINDOW_MS = 60_000;

@Injectable()
export class CopilotRateLimitGuard implements CanActivate {
  private readonly hitsByViewer = new Map<string, number[]>();

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & { authClaims?: { email?: string; preferred_username?: string } }
      >();
    const key = request.authClaims?.email ?? request.authClaims?.preferred_username ?? request.ip;
    const now = Date.now();
    const windowStart = now - WINDOW_MS;

    const hits = (this.hitsByViewer.get(key) ?? []).filter((timestamp) => timestamp > windowStart);
    if (hits.length >= MAX_MESSAGES_PER_WINDOW) {
      throw new HttpException(
        "muitas mensagens ao copiloto em pouco tempo — aguarde um instante",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    hits.push(now);
    this.hitsByViewer.set(key, hits);
    return true;
  }
}
