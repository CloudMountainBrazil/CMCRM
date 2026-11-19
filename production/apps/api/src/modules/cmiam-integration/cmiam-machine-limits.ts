import { HttpException } from "@nestjs/common";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/**
 * F3 do CMIaM, M2-4 — os três limites da porta de máquina (doc 03 §3): por IP e tamanho do corpo
 * (passo 1) e por `kid` (passo 9). São os ganchos `limitByIp`/`limitByKid` e `maxBodyBytes` do
 * `authenticateMachineRequest`, que devolve o `RATE_LIMITED` e o `PAYLOAD_TOO_LARGE` no envelope.
 *
 * - **IP:** `CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE` (padrão 300), o MESMO número e variável do balde
 *   `cmiam-machine` do `GlobalRateLimitGuard`. Em produção o guard global responde primeiro, com
 *   contagem idêntica; este contador existe para o verificador não depender da montagem do app e
 *   para o limite valer na ordem do contrato (antes de qualquer leitura de token).
 * - **`kid`:** `CMIAM_MACHINE_KID_RATE_LIMIT_PER_MINUTE` (padrão 300), por (`kid`, rota): cada rota
 *   tem balde próprio, como o doc 03 §3 pede para R06/R07/R08/R09 ("limite próprio, separado das
 *   demais"). Só chega aqui token com assinatura válida (passo 9 vem depois do 2), então o mapa não
 *   cresce por `kid` inventado.
 * - **Corpo:** `CMIAM_MACHINE_MAX_BODY_BYTES`, padrão 1 MiB.
 *
 * Instância única criada por factory no módulo (os `overrides` são dos testes). Em memória, por processo, janela fixa de 60 s: as mesmas ressalvas do `GlobalRateLimitGuard`
 * (registradas em `08-PENDENCIAS.md`). Valor inválido na variável cai no padrão, nunca em 0.
 */
const WINDOW_MS = 60_000;

/** 1 MiB: o padrão de `authenticateMachineRequest` e do doc 03 (o SDK não exporta a constante). */
const DEFAULT_MAX_BODY_BYTES = 1_048_576;

function positiveInt(name: string, fallback: number): number {
  const configured = Number(process.env[name]);
  return Number.isInteger(configured) && configured > 0 ? configured : fallback;
}

export interface CmiamMachineLimitValues {
  ipPerMinute: number;
  kidPerMinute: number;
  maxBodyBytes: number;
}

export class CmiamMachineLimits {
  private readonly store = new RateLimitBucketStore();
  readonly values: CmiamMachineLimitValues;

  constructor(overrides: Partial<CmiamMachineLimitValues> = {}) {
    this.values = {
      ipPerMinute: positiveInt("CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE", 300),
      kidPerMinute: positiveInt("CMIAM_MACHINE_KID_RATE_LIMIT_PER_MINUTE", 300),
      maxBodyBytes: positiveInt("CMIAM_MACHINE_MAX_BODY_BYTES", DEFAULT_MAX_BODY_BYTES),
      ...overrides,
    };
  }

  /** `Retry-After` em segundos se estourou, `undefined` se passou. */
  byIp(ip: string): number | undefined {
    return this.consume(`ip:${ip}`, this.values.ipPerMinute);
  }

  byKid(kid: string, route: string): number | undefined {
    return this.consume(`kid:${kid}:${route}`, this.values.kidPerMinute);
  }

  private consume(key: string, max: number): number | undefined {
    try {
      this.store.consume(key, WINDOW_MS, max, "limite da porta de máquina");
      return undefined;
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      const body = err.getResponse() as { retryAfterSeconds?: number };
      return body.retryAfterSeconds ?? 1;
    }
  }
}
