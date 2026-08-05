import { resolveEmailRetentionAction, resolveEncryptionPolicy, type PlanSlaTier } from "../src/privacy/retentionPolicy.js";

// Doc 06 §22 "privacidade" — confirma que o motor de decisão é o MESMO do Spike 8 (ADR 0008 §6),
// reaproveitado por import de workspace (`src/privacy/retentionPolicy.ts` deste spike é um
// re-export literal, não uma reimplementação — ver o comentário desse arquivo). Mesmos cenários
// do `prove-retention-policy.ts` do Spike 8, rodados aqui para confirmar que o comportamento é
// idêntico ao consumir a mesma função de dois spikes de provedor diferente.
const planTier: PlanSlaTier = { planId: "pro", rpoMinutes: 15, rtoMinutes: 60, maxRetentionGraceDays: 90, keyRotationDays: 90 };
const now = new Date("2026-08-05T00:00:00Z");

console.log(
  "[prove-retention-policy-reuse] contrato ativo → retain (mesma decisão fechada no ADR 0008 §6, aplicada a e-mail do Microsoft 365):",
  resolveEmailRetentionAction({ contractStatus: "active", orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now }).action === "retain",
);

const terminated120DaysAgo = new Date("2026-04-07T00:00:00Z");
console.log(
  "[prove-retention-policy-reuse] prazo de graça esgotado → anonymize/delete conforme configuração:",
  resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated120DaysAgo, orgConfiguredGraceDays: 60, erasureMode: "anonymize", planTier, now }).action === "anonymize",
);

const encryption = resolveEncryptionPolicy(planTier);
console.log("[prove-retention-policy-reuse] criptografia em repouso uniforme, independente do plano (não reaberta para Microsoft):", encryption.atRest === true && encryption.algorithm === "AES-256-GCM");
console.log("[prove-retention-policy-reuse] exclusão real é crypto-shredding, mesmo mecanismo do Spike 8:", encryption.deletionMechanism === "crypto-shredding");
console.log("[prove-retention-policy-reuse] parâmetros operacionais (RPO/RTO/rotação) continuam vindo do CMSaaS, não deste spike:", encryption.backupRpoMinutes === 15);
