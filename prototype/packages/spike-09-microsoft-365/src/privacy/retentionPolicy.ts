/**
 * Doc 06 §22 "privacidade" (não listada como bullet próprio no "Spike 06 — Microsoft 365", mas
 * exigida pelo handoff deste spike e pelo doc 09 §3: mesma profundidade e MESMA decisão de
 * retenção/criptografia do Spike 8, adaptada ao Graph). Este arquivo NÃO reabre nem reimplementa
 * a decisão — é um re-export literal do motor de decisão já fechado no Spike 8 (ADR 0008 §6),
 * que já foi desenhado agnóstico a provedor (a interface `PlanSlaTier` vem do CMSaaS, não do
 * Google nem da Microsoft; `EmailRetentionInput`/`resolveEmailRetentionAction`/
 * `resolveEncryptionPolicy` não têm nenhuma menção a Gmail/Graph). Reaproveitado por dependência
 * de workspace (`"spike-08-google-workspace": "workspace:*"`, `package.json`) — mesmo padrão já
 * usado pelo Spike 7 para depender de `spike-05-ai-runtime` — em vez de extrair um terceiro
 * pacote compartilhado: o único outro consumidor até agora é o próprio Spike 8, então promover
 * para um pacote `shared-*` agora seria abstração especulativa (uma segunda dependência real
 * validaria a extração; hoje ainda é só reaproveitamento direto).
 */
export {
  resolveEmailRetentionAction,
  resolveEncryptionPolicy,
  type EmailRetentionAction,
  type EmailRetentionDecision,
  type EmailRetentionInput,
  type EncryptionPolicy,
  type PlanSlaTier,
} from "spike-08-google-workspace/src/privacy/retentionPolicy.js";
