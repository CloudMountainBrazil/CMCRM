import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { RateLimitBucketStore } from "../../src/modules/shared/rate-limit-bucket-store.js";

/**
 * Motor único de rate-limit (doc 18 §2 Fase 1, item 2) — antes desta consolidação existiam 3
 * cópias independentes desta lógica (`GlobalRateLimitGuard`, `SimpleRateLimitGuard`,
 * `CopilotRateLimitGuard`) e só a de `GlobalRateLimitGuard`/`SimpleRateLimitGuard` podava o mapa;
 * a de `CopilotRateLimitGuard` nunca recebeu esse fix. Testa o motor isolado (os 3 guards ganham a
 * cobertura de uso real nos specs próprios) e prova explicitamente a poda, que é o achado de
 * segurança real desta consolidação.
 */
describe("RateLimitBucketStore", () => {
  it("permite até o teto e recusa a próxima com 429 e Retry-After acionável", () => {
    const store = new RateLimitBucketStore();
    store.consume("k", 60_000, 3, "limite");
    store.consume("k", 60_000, 3, "limite");
    store.consume("k", 60_000, 3, "limite");

    expect(() => store.consume("k", 60_000, 3, "limite")).toThrow(HttpException);
    try {
      store.consume("k", 60_000, 3, "limite");
    } catch (error) {
      const response = (error as HttpException).getResponse() as {
        statusCode: number;
        retryAfterSeconds: number;
        message: string;
      };
      expect(response.statusCode).toBe(429);
      expect(response.retryAfterSeconds).toBeGreaterThan(0);
      expect(response.message).toContain("limite");
      expect(response.message).toContain("tente novamente em");
    }
  });

  it("chaves diferentes têm baldes independentes — namespace evita colisão entre chamadores", () => {
    const store = new RateLimitBucketStore();
    store.consume("normal:ip-a", 60_000, 1, "x");
    // Mesmo IP, chamador diferente (namespace `cnpj:` vs `normal:`): balde separado.
    expect(() => store.consume("cnpj:ip-a", 60_000, 1, "x")).not.toThrow();
    // O balde original continua esgotado.
    expect(() => store.consume("normal:ip-a", 60_000, 1, "x")).toThrow(HttpException);
  });

  it("janela expira e libera nova cota para a mesma chave", () => {
    const store = new RateLimitBucketStore();
    const t0 = 1_000_000;
    store.consume("k", 1_000, 1, "x", t0);
    expect(() => store.consume("k", 1_000, 1, "x", t0 + 500)).toThrow(HttpException);
    // Depois da janela (1000ms), a mesma chave tem cota nova.
    expect(() => store.consume("k", 1_000, 1, "x", t0 + 1_001)).not.toThrow();
  });

  it("poda entradas expiradas quando o mapa cresce — o fix de segurança que não tinha propagado", () => {
    const store = new RateLimitBucketStore();
    const t0 = 1_000_000;
    // 5000 chaves com janela de 1ms cada — todas expiradas no instante seguinte.
    for (let index = 0; index < 5_000; index += 1) {
      store.consume(`stale-${index}`, 1, 1, "x", t0);
    }
    expect(store.size).toBe(5_000);

    // Uma nova chamada, bem depois da janela de todas: a poda roda (size >= 5000) ANTES de
    // registrar a chave nova — sem isto (o bug que `CopilotRateLimitGuard` tinha antes desta
    // consolidação) o mapa cresceria para sempre, uma entrada por identidade vista na vida do
    // processo.
    store.consume("fresh", 1_000, 1, "x", t0 + 10_000);
    expect(store.size).toBe(1);
  });
});
