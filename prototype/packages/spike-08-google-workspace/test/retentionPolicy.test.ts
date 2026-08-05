import { describe, expect, it } from "vitest";
import { resolveEmailRetentionAction, resolveEncryptionPolicy, type PlanSlaTier } from "../src/privacy/retentionPolicy.js";

const planTier: PlanSlaTier = { planId: "pro", rpoMinutes: 15, rtoMinutes: 60, maxRetentionGraceDays: 90, keyRotationDays: 90 };
const now = new Date("2026-08-05T00:00:00Z");

describe("retention policy", () => {
  it("retém enquanto o contrato está ativo (doc 07 decisão #6)", () => {
    const decision = resolveEmailRetentionAction({ contractStatus: "active", orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now });
    expect(decision.action).toBe("retain");
  });

  it("retém dentro do prazo de graça configurado após encerramento", () => {
    const terminatedAt = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt, orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now });
    expect(decision.action).toBe("retain");
  });

  it("anonimiza depois que o prazo de graça esgota, quando erasureMode=anonymize", () => {
    const terminatedAt = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt, orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now });
    expect(decision.action).toBe("anonymize");
  });

  it("exclui (delete) depois que o prazo de graça esgota, quando erasureMode=delete", () => {
    const terminatedAt = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt, orgConfiguredGraceDays: 30, erasureMode: "delete", planTier, now });
    expect(decision.action).toBe("delete");
  });

  it("clampa o prazo configurado pela organização ao teto do plano — organização não pode configurar retenção indefinida", () => {
    const terminatedAt = new Date(now.getTime() - 100 * 24 * 60 * 60 * 1000);
    // org tentou configurar 365 dias de graça, mas o plano só permite 90
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt, orgConfiguredGraceDays: 365, erasureMode: "delete", planTier, now });
    expect(decision.action).toBe("delete");
  });

  it("respeita um prazo configurado pela org menor que o teto do plano", () => {
    const terminatedAt = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000);
    const decision = resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt, orgConfiguredGraceDays: 10, erasureMode: "delete", planTier, now });
    expect(decision.action).toBe("delete");
  });

  it("lança erro se contractStatus=terminated sem terminatedAt", () => {
    expect(() =>
      resolveEmailRetentionAction({ contractStatus: "terminated", orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now }),
    ).toThrow();
  });

  it("exige criptografia em repouso independente do tier do plano", () => {
    const barato: PlanSlaTier = { planId: "starter", rpoMinutes: 60, rtoMinutes: 240, maxRetentionGraceDays: 30, keyRotationDays: 180 };
    const caro: PlanSlaTier = { planId: "enterprise", rpoMinutes: 5, rtoMinutes: 15, maxRetentionGraceDays: 180, keyRotationDays: 30 };
    expect(resolveEncryptionPolicy(barato).atRest).toBe(true);
    expect(resolveEncryptionPolicy(caro).atRest).toBe(true);
  });

  it("parâmetros operacionais de criptografia (RPO/RTO/rotação) variam conforme o plano vindo do CMSaaS", () => {
    const policy = resolveEncryptionPolicy(planTier);
    expect(policy.backupRpoMinutes).toBe(15);
    expect(policy.backupRtoMinutes).toBe(60);
    expect(policy.keyRotationDays).toBe(90);
    expect(policy.deletionMechanism).toBe("crypto-shredding");
  });
});
