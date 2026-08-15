import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * Limite real simples por IP (janela fixa em memória, `RateLimitBucketStore` — doc 18 §2 Fase 1,
 * item 2) — os 2 endpoints de `cnpj-enrichment` (`lookup`/`extract`) são deliberadamente SEM guard
 * de sessão (doc 12 Fase 15: precisam funcionar no wizard de Setup, antes de qualquer
 * tenant/sessão existir — mesma situação de `organizations/bootstrap`), mas `extract` chama a
 * OpenAI de verdade (custo real) — sem isto, um IP anônimo poderia gerar custo real
 * indefinidamente. Mesmo espírito pragmático de `IMPORT_MAX_ROWS_PER_FILE` (`CompaniesService`):
 * um limite real e documentado, não um mecanismo distribuído (single-instance, `infra/dedicated`
 * é um único container de API — revisitar com Redis se a instalação virar multi-instância).
 */
const MAX_REQUESTS_PER_WINDOW = 20;
const WINDOW_MS = 60_000;

@Injectable()
export class SimpleRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const key = `cnpj:${request.ip}`;
    this.store.consume(
      key,
      WINDOW_MS,
      MAX_REQUESTS_PER_WINDOW,
      "muitas requisições de enriquecimento de CNPJ",
    );
    return true;
  }
}
