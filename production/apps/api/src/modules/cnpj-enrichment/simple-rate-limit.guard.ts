import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";

/**
 * Limite real simples por IP (janela deslizante em memória) — os 2 endpoints de
 * `cnpj-enrichment` (`lookup`/`extract`) são deliberadamente SEM guard de sessão (doc 12
 * Fase 15: precisam funcionar no wizard de Setup, antes de qualquer tenant/sessão existir —
 * mesma situação de `organizations/bootstrap`), mas `extract` chama a OpenAI de verdade
 * (custo real) — sem isto, um IP anônimo poderia gerar custo real indefinidamente. Mesmo
 * espírito pragmático de `IMPORT_MAX_ROWS_PER_FILE` (`CompaniesService`): um limite real e
 * documentado, não um mecanismo distribuído (single-instance, `infra/dedicated` é um único
 * container de API — revisitar com Redis se a instalação virar multi-instância).
 */
const MAX_REQUESTS_PER_WINDOW = 20;
const WINDOW_MS = 60_000;

@Injectable()
export class SimpleRateLimitGuard implements CanActivate {
  private readonly hitsByIp = new Map<string, number[]>();
  private lastSweepAt = 0;

  /**
   * Revisão de segurança da Fase 2 (Médio #3): o `Map` nunca era podado — cada IP visto
   * ficava para sempre em memória. Varredura barata, no máximo uma vez por janela.
   */
  private sweep(now: number): void {
    if (now - this.lastSweepAt < WINDOW_MS) return;
    this.lastSweepAt = now;
    const windowStart = now - WINDOW_MS;
    for (const [ip, hits] of this.hitsByIp) {
      const recent = hits.filter((timestamp) => timestamp > windowStart);
      if (recent.length === 0) this.hitsByIp.delete(ip);
      else this.hitsByIp.set(ip, recent);
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const ip = request.ip;
    const now = Date.now();
    const windowStart = now - WINDOW_MS;
    this.sweep(now);

    const hits = (this.hitsByIp.get(ip) ?? []).filter((timestamp) => timestamp > windowStart);
    if (hits.length >= MAX_REQUESTS_PER_WINDOW) {
      throw new HttpException(
        "muitas requisições de enriquecimento de CNPJ — tente novamente em instantes",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    hits.push(now);
    this.hitsByIp.set(ip, hits);
    return true;
  }
}
