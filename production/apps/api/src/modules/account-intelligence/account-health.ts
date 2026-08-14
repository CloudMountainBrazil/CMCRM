import type { AccountHealthMetrics } from "db";

/**
 * Health score 0-100 da CONTA e os fatores que o explicam (doc 14 §2 Fase 6, escopo 1 —
 * "health score 0-100 com fatores explicados"). **Determinístico, calculado no banco, sem
 * LLM** — o §1 princípio 4 e o próprio prompt da fase exigem isso explicitamente.
 *
 * ⚠ **Função pura, sem I/O, de propósito.** Ela recebe os contadores brutos e devolve o
 * veredito. É o que permite gravar em `account_health_snapshots` só os FATOS (migration 0054)
 * e comparar dois dias com a mesma regra: se o veredito fosse gravado, mudar um peso amanhã
 * tornaria a série incomparável consigo mesma — a mesma decisão que a Fase 5 tomou em
 * `pipeline_health_snapshots`.
 *
 * ⚠ **Não recria `assessOpportunityRisk()`.** Aquele motor (Fase 5) avalia UMA oportunidade e
 * continua sendo o dono dessa pergunta — `AccountFactsService` o chama por oportunidade para
 * montar a lista de riscos da conta. Aqui o assunto é outro: a saúde da CONTA, que agrega
 * sinais que não existem no nível da oportunidade (situação cadastral, cobertura de
 * decisores, postura hostil, silêncio da conta inteira). O que os dois compartilham é a
 * FORMA — fator com rótulo explicando por que entrou — e o vocabulário de severidade.
 *
 * Só há desconto, nunca bônus: 100 é "nada de errado encontrado", e cada fator diz quanto
 * tirou e por quê. Score sem fator nenhum não é elogio à conta, é ausência de sinal ruim — e
 * a tela diz isso com essas palavras (princípio 5: honestidade sobre dado ausente).
 */

export type AccountHealthSeverity = "saudavel" | "atencao" | "risco" | "critico";

export interface AccountHealthFactor {
  key: string;
  label: string;
  /** Quanto este fator tirou do score (sempre positivo; é um desconto). */
  impact: number;
  severity: AccountHealthSeverity;
}

export interface AccountHealthVerdict {
  score: number;
  severity: AccountHealthSeverity;
  factors: AccountHealthFactor[];
}

/** Silêncio: os mesmos 14 dias que `assessOpportunityRisk` já usa, para as duas telas não discordarem sobre o que é "sem contato". */
const SILENT_DAYS = 14;
const LONG_SILENT_DAYS = 30;
/** Teto do desconto acumulado por oportunidades problemáticas: uma conta com 20 negócios parados não pode zerar mais rápido que uma com 3 — o sinal já saturou. */
const OPPORTUNITY_FACTOR_CAP = 30;

export function assessAccountHealth(metrics: AccountHealthMetrics): AccountHealthVerdict {
  const factors: AccountHealthFactor[] = [];

  if (metrics.registrationIrregular) {
    factors.push({
      key: "cnpj_irregular",
      label:
        "CNPJ em situação cadastral irregular na Receita — não se fatura contra esta empresa até regularizar",
      impact: 25,
      severity: "critico",
    });
  }

  if (metrics.contactsTotal === 0) {
    factors.push({
      key: "sem_contato",
      label: "Nenhum contato cadastrado nesta conta — não há com quem falar",
      impact: 20,
      severity: "critico",
    });
  } else if (metrics.contactsTotal === 1) {
    factors.push({
      key: "contato_unico",
      label: "Conta com um único contato — a relação inteira depende de uma pessoa",
      impact: 12,
      severity: "risco",
    });
  }

  if (metrics.contactsTotal > 0 && metrics.contactsWithDecisionRole === 0) {
    factors.push({
      key: "sem_decisor_mapeado",
      label: "Nenhum contato com papel de decisão mapeado — o decisor é desconhecido",
      impact: 10,
      severity: "risco",
    });
  }

  if (metrics.contactsHostileWithoutPlan > 0) {
    factors.push({
      key: "decisor_hostil_sem_plano",
      label: `${metrics.contactsHostileWithoutPlan} decisor(es) com postura opositora/cética e nenhuma tarefa aberta para tratar`,
      impact: 15,
      severity: "risco",
    });
  }

  if (!metrics.hasOwner) {
    factors.push({
      key: "sem_responsavel",
      label: "Conta sem responsável — ninguém é cobrado por ela",
      impact: 12,
      severity: "risco",
    });
  }

  if (metrics.daysSinceLastInteraction === null) {
    factors.push({
      key: "sem_interacao_registrada",
      label: "Nenhuma interação registrada nesta conta",
      impact: 10,
      severity: "risco",
    });
  } else if (metrics.daysSinceLastInteraction >= LONG_SILENT_DAYS) {
    factors.push({
      key: "silencio_prolongado",
      label: `Silêncio prolongado: ${metrics.daysSinceLastInteraction} dias sem interação registrada`,
      impact: 18,
      severity: "critico",
    });
  } else if (metrics.daysSinceLastInteraction >= SILENT_DAYS) {
    factors.push({
      key: "silencio",
      label: `${metrics.daysSinceLastInteraction} dias sem interação registrada`,
      impact: 8,
      severity: "atencao",
    });
  }

  let opportunityImpact = 0;
  const pushOpportunityFactor = (factor: AccountHealthFactor) => {
    const remaining = OPPORTUNITY_FACTOR_CAP - opportunityImpact;
    if (remaining <= 0) return;
    const impact = Math.min(factor.impact, remaining);
    opportunityImpact += impact;
    factors.push({ ...factor, impact });
  };

  if (metrics.openOpportunitiesStale21d > 0) {
    pushOpportunityFactor({
      key: "oportunidade_parada",
      label: `${metrics.openOpportunitiesStale21d} oportunidade(s) parada(s) há mais de 21 dias na mesma etapa`,
      impact: 8 * Math.min(metrics.openOpportunitiesStale21d, 3),
      severity: "risco",
    });
  }
  if (metrics.openOpportunitiesOverdueClose > 0) {
    pushOpportunityFactor({
      key: "fechamento_vencido",
      label: `${metrics.openOpportunitiesOverdueClose} oportunidade(s) com data de fechamento vencida`,
      impact: 6 * Math.min(metrics.openOpportunitiesOverdueClose, 3),
      severity: "risco",
    });
  }
  if (metrics.openOpportunitiesWithoutNextAction > 0) {
    pushOpportunityFactor({
      key: "sem_proxima_acao",
      label: `${metrics.openOpportunitiesWithoutNextAction} oportunidade(s) aberta(s) sem próxima ação definida`,
      impact: 4 * Math.min(metrics.openOpportunitiesWithoutNextAction, 3),
      severity: "atencao",
    });
  }

  if (metrics.overdueTasks > 0) {
    factors.push({
      key: "tarefas_vencidas",
      label: `${metrics.overdueTasks} tarefa(s) vencida(s) nesta conta`,
      impact: Math.min(4 * metrics.overdueTasks, 10),
      severity: "atencao",
    });
  }

  const score = Math.max(0, Math.min(100, 100 - factors.reduce((sum, f) => sum + f.impact, 0)));
  const severity: AccountHealthSeverity =
    score >= 80 ? "saudavel" : score >= 60 ? "atencao" : score >= 40 ? "risco" : "critico";

  return { score, severity, factors };
}

export const ACCOUNT_HEALTH_SEVERITY_LABEL: Record<AccountHealthSeverity, string> = {
  saudavel: "Saudável",
  atencao: "Atenção",
  risco: "Risco",
  critico: "Crítico",
};
