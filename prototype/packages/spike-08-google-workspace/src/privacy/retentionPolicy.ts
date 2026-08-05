/**
 * Doc 06 §22 "privacidade (o que é lido, retido, e por quanto tempo)" — a decisão de
 * retenção/criptografia de e-mail que este spike força fechar (doc 07 §2.19, doc 09 §3). Reaproveita
 * DUAS decisões já fechadas, não inventa uma terceira:
 *
 * - Doc 07 §1, decisão #6 (política de retenção padrão): "retenção enquanto o contrato estiver
 *   ativo; exclusão/anonimização conforme LGPD após encerramento, com prazo configurável por
 *   organização" — aplicada aqui especificamente a e-mail.
 * - Doc 07 §1, decisão #13 (SLA e RPO/RTO por plano): "reaproveitar o mesmo framework de
 *   SLA/backup/recuperação já validado no CMSaaS para o PreSales" — na prática (doc 07 §1,
 *   decisões #7/#8/#9), planos/limites/SLA NÃO são geridos dentro do CMCRM, são geridos e
 *   configurados centralmente no CMSaaS. Por isso `PlanSlaTier` aqui é um INPUT vindo de fora
 *   (do CMSaaS, via o cliente OpenAPI do Spike 11 em produção) — este spike não define tiers de
 *   RPO/RTO novos, só consome o formato e prova a lógica de decisão em cima dele.
 */
export interface PlanSlaTier {
  planId: string;
  /** Recovery Point Objective do backup do armazenamento de e-mail — quantos minutos de dado, no
   * pior caso, podem ser perdidos entre backups. Vem do CMSaaS, não decidido aqui. */
  rpoMinutes: number;
  /** Recovery Time Objective — quanto tempo, no pior caso, leva para restaurar. Vem do CMSaaS. */
  rtoMinutes: number;
  /** Teto de prazo de graça que uma organização pode configurar após encerramento de contrato
   * antes da exclusão/anonimização ser forçada — evita que um plano barato configure retenção
   * indefinida de dado sensível de e-mail à revelia do SLA contratado. */
  maxRetentionGraceDays: number;
  /** Cadência de rotação da chave de envelope usada para criptografar o conteúdo de e-mail deste
   * tenant — parâmetro operacional que varia por plano (mais rigor em planos maiores), não a
   * exigência de criptografia em si (essa é uniforme, ver `resolveEncryptionPolicy`). */
  keyRotationDays: number;
}

export type EmailRetentionAction = "retain" | "anonymize" | "delete";

export interface EmailRetentionDecision {
  action: EmailRetentionAction;
  reason: string;
}

export interface EmailRetentionInput {
  contractStatus: "active" | "terminated";
  terminatedAt?: Date;
  now?: Date;
  /** Prazo de graça configurado pela organização (doc 07 decisão #6, "prazo configurável por
   * organização") — clampado ao teto do plano, nunca confiado cegamente. */
  orgConfiguredGraceDays: number;
  /** Doc 07 decisão #6 usa "exclusão/anonimização" (uma ou outra) — a escolha entre as duas é uma
   * configuração operacional da organização, não uma decisão de arquitetura nova deste spike. */
  erasureMode: "anonymize" | "delete";
  planTier: PlanSlaTier;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Decide a ação de retenção para o conteúdo de e-mail de um tenant. Lógica pura, sem I/O — o
 * chamador real (fora do escopo deste spike de validação) é responsável por buscar
 * `contractStatus`/`terminatedAt` do CRM e `planTier` do CMSaaS antes de chamar isto.
 */
export function resolveEmailRetentionAction(input: EmailRetentionInput): EmailRetentionDecision {
  if (input.contractStatus === "active") {
    return { action: "retain", reason: "Contrato ativo — doc 07 decisão #6: retenção enquanto o contrato estiver ativo." };
  }

  if (!input.terminatedAt) {
    throw new Error("contractStatus 'terminated' exige terminatedAt.");
  }

  const now = input.now ?? new Date();
  const effectiveGraceDays = Math.min(input.orgConfiguredGraceDays, input.planTier.maxRetentionGraceDays);
  const daysSinceTermination = (now.getTime() - input.terminatedAt.getTime()) / DAY_MS;

  if (daysSinceTermination < effectiveGraceDays) {
    return {
      action: "retain",
      reason: `Dentro do prazo de graça pós-encerramento (${daysSinceTermination.toFixed(1)}/${effectiveGraceDays} dias, teto do plano ${input.planTier.planId}=${input.planTier.maxRetentionGraceDays}d).`,
    };
  }

  return {
    action: input.erasureMode,
    reason: `Prazo de graça pós-encerramento esgotado (${effectiveGraceDays} dias) — doc 07 decisão #6, LGPD: ${input.erasureMode === "anonymize" ? "anonimização" : "exclusão"} do conteúdo de e-mail.`,
  };
}

export interface EncryptionPolicy {
  atRest: true;
  algorithm: "AES-256-GCM";
  keyGranularity: "per-tenant";
  keyRotationDays: number;
  backupRpoMinutes: number;
  backupRtoMinutes: number;
  inTransit: "TLS 1.2+";
  /** Quando `action` de retenção vira "delete", a exclusão real é crypto-shredding (destruir a
   * chave de envelope do tenant, não apagar cada linha/blob individualmente) — irreversível,
   * auditável e correto para "direito ao esquecimento" da LGPD em escala, sem depender de
   * localizar cada cópia física do conteúdo (backups incluídos, que se tornam inutilizáveis assim
   * que a chave correspondente é destruída). */
  deletionMechanism: "crypto-shredding";
}

/**
 * Doc 06 §22 "privacidade" (metade de criptografia). A EXIGÊNCIA de criptografia em repouso não
 * varia por plano — conteúdo de e-mail é sensível (LGPD) independente do tier contratado, mesma
 * postura de isolamento por tenant já provada no Spike 2 (ADR 0002, RLS) e no Spike 3 (ADR 0004,
 * fronteira Keycloak por org_id) — o que VARIA por plano são os parâmetros operacionais em volta
 * (RPO/RTO de backup, cadência de rotação de chave), que vêm do CMSaaS (doc 07 decisão #13).
 */
export function resolveEncryptionPolicy(planTier: PlanSlaTier): EncryptionPolicy {
  return {
    atRest: true,
    algorithm: "AES-256-GCM",
    keyGranularity: "per-tenant",
    keyRotationDays: planTier.keyRotationDays,
    backupRpoMinutes: planTier.rpoMinutes,
    backupRtoMinutes: planTier.rtoMinutes,
    inTransit: "TLS 1.2+",
    deletionMechanism: "crypto-shredding",
  };
}
