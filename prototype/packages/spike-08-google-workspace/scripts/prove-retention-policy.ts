import { resolveEmailRetentionAction, resolveEncryptionPolicy, type PlanSlaTier } from "../src/privacy/retentionPolicy.js";

// Lógica pura (doc 09 §3 "privacidade") — roda hoje, sem nenhuma credencial real. `planTier`
// simula o formato que viria do CMSaaS (doc 07 decisão #13) — este spike não inventa os números,
// só prova a lógica de decisão em cima deles.
const planTier: PlanSlaTier = { planId: "pro", rpoMinutes: 15, rtoMinutes: 60, maxRetentionGraceDays: 90, keyRotationDays: 90 };
const now = new Date("2026-08-05T00:00:00Z");

console.log(
  "[prove-retention-policy] contrato ativo → retain:",
  resolveEmailRetentionAction({ contractStatus: "active", orgConfiguredGraceDays: 30, erasureMode: "anonymize", planTier, now }).action === "retain",
);

const terminated30DaysAgo = new Date("2026-07-06T00:00:00Z");
console.log(
  "[prove-retention-policy] encerrado há 30 dias, prazo de graça de 60 → ainda retain:",
  resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated30DaysAgo, orgConfiguredGraceDays: 60, erasureMode: "anonymize", planTier, now }).action === "retain",
);

const terminated120DaysAgo = new Date("2026-04-07T00:00:00Z");
console.log(
  "[prove-retention-policy] encerrado há 120 dias, prazo de graça de 60 → anonymize:",
  resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated120DaysAgo, orgConfiguredGraceDays: 60, erasureMode: "anonymize", planTier, now }).action === "anonymize",
);

console.log(
  "[prove-retention-policy] prazo configurado pela org (365d) é clampado ao teto do plano (90d):",
  resolveEmailRetentionAction({ contractStatus: "terminated", terminatedAt: terminated120DaysAgo, orgConfiguredGraceDays: 365, erasureMode: "delete", planTier, now }).action === "delete",
);

const encryption = resolveEncryptionPolicy(planTier);
console.log("[prove-retention-policy] criptografia em repouso sempre exigida, independente do plano:", encryption.atRest === true);
console.log("[prove-retention-policy] parâmetros operacionais (RPO/RTO/rotação de chave) vêm do plano:", encryption.backupRpoMinutes === 15 && encryption.keyRotationDays === 90);
console.log("[prove-retention-policy] mecanismo de exclusão é crypto-shredding:", encryption.deletionMechanism === "crypto-shredding");
