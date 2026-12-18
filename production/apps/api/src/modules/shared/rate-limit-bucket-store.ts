import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * Motor único de rate-limit em memória (janela fixa por chave), usado pelos 3 guards que antes
 * tinham cada um a própria cópia da lógica (doc 18 §2 Fase 1, item 2):
 * `GlobalRateLimitGuard` (cota normal por IP, config dinâmica de `platform_settings`),
 * `SimpleRateLimitGuard` (cnpj-enrichment, cota fixa por IP) e `CopilotRateLimitGuard` (cota fixa
 * por usuário autenticado). Antes desta consolidação, `CopilotRateLimitGuard` era a única das três
 * que nunca podava o `Map` — o próprio arquivo se descrevia como "cópia pragmática" do de
 * cnpj-enrichment, mas ficou pra trás quando `SimpleRateLimitGuard` ganhou a poda na revisão de
 * segurança da Fase 2 do doc 12 (Médio #3). Um `Map` que nunca esvazia é crescimento de memória sem
 * teto pela vida do processo — com esta consolidação a poda vive num lugar só e os 3 pontos de uso
 * a recebem automaticamente.
 *
 * Fixed-window (não sliding-window): mesma semântica que `GlobalRateLimitGuard` já usava — a
 * referência apontada pelo doc 18. É uma troca deliberada e aceita para `SimpleRateLimitGuard` e
 * `CopilotRateLimitGuard`, que antes usavam sliding-window (array de timestamps): fixed-window é
 * ligeiramente mais permissivo na borda da janela, mas o teto por janela continua real e
 * comprovado por teste — não é enfraquecimento de segurança, é a mesma disciplina em todo lugar.
 *
 * Em memória, por processo — mesma limitação já documentada nos 3 guards: instalação de réplica
 * única é exata; múltiplas réplicas dividem o teto efetivo por réplica. Migrar para Redis/Postgres
 * é pendência registrada, não desta fase.
 */

interface Bucket {
  count: number;
  /** Epoch ms em que a janela atual expira. */
  resetAt: number;
}

export class RateLimitBucketStore {
  private readonly buckets = new Map<string, Bucket>();
  /** Última varredura de poda: sem isto, 5000+ baldes vivos faziam uma varredura O(n) POR requisição. */
  private lastSweepAt = 0;

  /** Só para teste: prova que a poda de fato encolhe o mapa (não expõe nada além do tamanho). */
  get size(): number {
    return this.buckets.size;
  }

  /** Remove janelas expiradas — sem isto o mapa cresce por identidade vista, para sempre. */
  private evictExpired(now: number): void {
    if (this.buckets.size < 5_000) return;
    // Revisão de segurança 18/12/2026 (M1): no máximo uma varredura por segundo.
    if (now - this.lastSweepAt < 1_000) return;
    this.lastSweepAt = now;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  /**
   * Registra uma requisição para `key` e lança 429 (com `Retry-After` acionável) se a janela atual
   * já estourou `maxRequests`. `key` deve já incluir o namespace do chamador (ex. `normal:`,
   * `cnpj:`, `copilot:`) — os baldes são compartilhados por instância, um namespace por chamador
   * evita colisão entre guards diferentes que usem a mesma store.
   */
  consume(
    key: string,
    windowMs: number,
    maxRequests: number,
    message: string,
    now: number = Date.now(),
  ): void {
    this.evictExpired(now);

    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }

    bucket.count += 1;
    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `${message} — tente novamente em ${retryAfterSeconds}s`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
