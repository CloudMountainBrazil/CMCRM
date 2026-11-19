/**
 * F3 do CMIaM, C-2a — parâmetros do login de contingência (doc 02 §6, §7 e §11). Tudo com padrão do
 * documento e limite de faixa; valor inválido cai no padrão, nunca em zero.
 *
 *   CMIAM_CONTINGENCY_SESSION_HOURS          sessão limitada, padrão 2, de 1 a 8
 *   CMIAM_CONTINGENCY_VERIFIER_TTL_DAYS      validade do verificador, padrão 90, de 1 a 365
 *   CMIAM_CONTINGENCY_IP_MAX                 tentativas por IP em 15 min, padrão 20
 *   CMIAM_CONTINGENCY_ID_THRESHOLD           falhas por identificador em 15 min antes do atraso, padrão 5
 *   CMIAM_CONTINGENCY_GLOBAL_FAILURES        falhas por organização em 15 min para o alerta crítico, padrão 100
 *   CMIAM_START_IP_MAX                       pedidos de `GET /auth/cmiam/start` por IP em 1 min, padrão 60
 */
export const CMIAM_CONTINGENCY_OPTIONS = Symbol("CMIAM_CONTINGENCY_OPTIONS");

export interface ContingencyOptions {
  sessionHours: number;
  verifierTtlDays: number;
  ipMax: number;
  idThreshold: number;
  /** Limiar por identificador depois do alerta global (doc 02 §6). */
  idThresholdUnderAlert: number;
  globalFailures: number;
  windowMs: number;
  /** `start` por IP (Postgres): máximo na janela de `startWindowMs`. */
  startIpMax: number;
  startWindowMs: number;
  /** Teto da espera progressiva do par (identificador, IP), em segundos (doc 02 §6: de 1 s a 30 s). */
  maxDelaySeconds: number;
  /** Só o teste troca este. */
  now: () => number;
}

function inteiro(
  nome: string,
  padrao: number,
  min: number,
  max: number,
  env: NodeJS.ProcessEnv,
): number {
  const bruto = Number.parseInt(env[nome] ?? "", 10);
  return Number.isFinite(bruto) ? Math.min(max, Math.max(min, bruto)) : padrao;
}

export function lerOpcoesDoAmbiente(env: NodeJS.ProcessEnv = process.env): ContingencyOptions {
  return {
    sessionHours: inteiro("CMIAM_CONTINGENCY_SESSION_HOURS", 2, 1, 8, env),
    verifierTtlDays: inteiro("CMIAM_CONTINGENCY_VERIFIER_TTL_DAYS", 90, 1, 365, env),
    ipMax: inteiro("CMIAM_CONTINGENCY_IP_MAX", 20, 1, 10_000, env),
    idThreshold: inteiro("CMIAM_CONTINGENCY_ID_THRESHOLD", 5, 1, 1_000, env),
    idThresholdUnderAlert: 3,
    globalFailures: inteiro("CMIAM_CONTINGENCY_GLOBAL_FAILURES", 100, 1, 1_000_000, env),
    windowMs: 15 * 60 * 1000,
    startIpMax: inteiro("CMIAM_START_IP_MAX", 60, 1, 100_000, env),
    startWindowMs: 60 * 1000,
    maxDelaySeconds: 30,
    now: () => Date.now(),
  };
}
