import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * Achado Médio #2 da revisão de segurança da Fase 2 (TAREFA X2C): `POST /cnpj-enrichment/lookup`
 * gastava a MESMA cota (`SimpleRateLimitGuard`, 20/min por IP) para o wizard de Setup anônimo e
 * para os dois cadastros autenticados do CRM (`CreateCompanyDialog`/`ImportCompaniesDialog`) — e
 * os três, por trás, batem na MESMA chave de instalação no CMSaaS (`resolveCmsaasApiKey`). Vários
 * IPs anônimos, cada um abaixo do teto por IP, esgotavam o orçamento real da instalação e
 * degradavam o enriquecimento de quem está logado.
 *
 * Correção: `PostInstallAuthGuard` (já usado por `/extract`, mesmo módulo) roda ANTES deste guard
 * na rota `lookup` e popula `request.tenantContext` quando a chamada é autenticada — este guard só
 * lê o resultado, nunca decide autenticação sozinho. Dois orçamentos isolados, mesmo motor
 * (`RateLimitBucketStore`, namespaces diferentes, doc 18 §2 Fase 1 item 2):
 *
 * - AUTENTICADO (`tenantContext` presente — sempre que já existe organização, por construção do
 *   `PostInstallAuthGuard`): teto por IP igual ao que `SimpleRateLimitGuard` sempre teve (20/min),
 *   só que num balde próprio — não compete mais com o anônimo.
 * - ANÔNIMO (sem `tenantContext` — só existe enquanto NENHUMA organização existe, ou seja, só
 *   durante o wizard de Setup): teto bem mais estrito por IP (5/min) E um teto GLOBAL do caminho
 *   anônimo inteiro (30/min, somado entre todos os IPs) — o que nenhum guard anterior media.
 */
const WINDOW_MS = 60_000;

const AUTHENTICATED_MAX_PER_IP = 20;

const ANONYMOUS_MAX_PER_IP = 5;
const ANONYMOUS_MAX_TOTAL = 30;
const ANONYMOUS_GLOBAL_KEY = "cnpj-lookup-anon:global";

@Injectable()
export class CnpjLookupRateLimitGuard implements CanActivate {
  private readonly store = new RateLimitBucketStore();

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { tenantContext?: TenantContext }>();

    if (request.tenantContext) {
      this.store.consume(
        `cnpj-lookup-auth:${request.ip}`,
        WINDOW_MS,
        AUTHENTICATED_MAX_PER_IP,
        "muitas requisições de enriquecimento de CNPJ",
      );
      return true;
    }

    this.store.consume(
      `cnpj-lookup-anon:${request.ip}`,
      WINDOW_MS,
      ANONYMOUS_MAX_PER_IP,
      "muitas requisições de enriquecimento de CNPJ",
    );
    this.store.consume(
      ANONYMOUS_GLOBAL_KEY,
      WINDOW_MS,
      ANONYMOUS_MAX_TOTAL,
      "muitas requisições de enriquecimento de CNPJ",
    );
    return true;
  }
}
