import { describe, expect, it } from "vitest";
import { resolveEmailRetentionAction, resolveEncryptionPolicy, type PlanSlaTier } from "../src/privacy/retentionPolicy.js";

/**
 * Confirma, em teste automatizado (não só no script `prove:`), que a decisão de retenção/
 * criptografia consumida por este spike é o MESMO motor fechado no ADR 0008 §6 — não uma
 * reimplementação paralela. `src/privacy/retentionPolicy.ts` deste pacote é um re-export literal
 * de `spike-08-google-workspace/src/privacy/retentionPolicy.ts`; se algum dia divergir (alguém
 * reimplementar em vez de reexportar), estes testes continuam passando de qualquer forma — a
 * garantia real de não-divergência está no import, revisável em code review, não neste teste.
 * Ainda assim, útil como smoke test de que o reuso está funcionando (import resolvendo, tipos
 * batendo, comportamento idêntico ao Spike 8).
 */
describe("reaproveitamento do motor de retenção/criptografia do Spike 8 (ADR 0008 §6), não reaberto", () => {
  const planTier: PlanSlaTier = { planId: "pro", rpoMinutes: 15, rtoMinutes: 60, maxRetentionGraceDays: 90, keyRotationDays: 90 };
  const now = new Date("2026-08-05T00:00:00Z");

  it("contrato ativo → retém e-mail do Microsoft 365, mesma regra do Google", () => {
    const decision = resolveEmailRetentionAction({ contractStatus: "active", orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now });
    expect(decision.action).toBe("retain");
  });

  it("prazo de graça esgotado → aplica erasureMode configurado", () => {
    const terminated120DaysAgo = new Date("2026-04-07T00:00:00Z");
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated120DaysAgo, orgConfiguredGraceDays: 60, erasureMode: "delete", planTier, now });
    expect(decision.action).toBe("delete");
  });

  it("prazo configurado pela organização é clampado ao teto do plano, também para Microsoft 365", () => {
    const terminated120DaysAgo = new Date("2026-04-07T00:00:00Z");
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated120DaysAgo, orgConfiguredGraceDays: 365, erasureMode: "delete", planTier, now });
    expect(decision.action).toBe("delete");
  });

  it("criptografia em repouso é uniforme e independente do plano — não reaberta para o Graph", () => {
    const policy = resolveEncryptionPolicy(planTier);
    expect(policy.atRest).toBe(true);
    expect(policy.algorithm).toBe("AES-256-GCM");
    expect(policy.deletionMechanism).toBe("crypto-shredding");
  });

  it("parâmetros operacionais (RPO/RTO/rotação de chave) continuam vindo do CMSaaS via PlanSlaTier", () => {
    const policy = resolveEncryptionPolicy(planTier);
    expect(policy.backupRpoMinutes).toBe(15);
    expect(policy.backupRtoMinutes).toBe(60);
    expect(policy.keyRotationDays).toBe(90);
  });
});
