import { diasDeAtrasoDoFechamento } from "db";
/**
 * Severidade, impacto e ação recomendada para "Pipeline em risco" e "Qualidade dos dados"
 * (doc 14 §2 Fase 5 escopo 5, D23).
 *
 * A heurística anterior (`opportunityRiskLevel`, Fase 11 do doc 10) olhava dois sinais:
 * `risks[]` preenchido à mão e ausência de próxima ação. Ela continua válida e continua sendo
 * usada — o que muda aqui é que o §2 pede **severidade, impacto financeiro, responsável e ação
 * em lote**, e para isso dois sinais não bastam: uma oportunidade de R$ 500 mil parada há 40
 * dias com data de fechamento vencida não pode sair no mesmo balde de uma de R$ 2 mil sem
 * próxima ação.
 *
 * Cada fator diz **por que** entrou (o texto vai para a tela) e quanto pesa. O peso não é
 * arbitrário: é a distância entre "faltou preencher um campo" e "o negócio está morrendo".
 */

export type RiskSeverity = "critico" | "alto" | "medio" | "baixo";

export interface RiskFactor {
  key: string;
  label: string;
  weight: number;
}

export interface RiskInput {
  risks: string[] | null;
  nextAction: string | null;
  expectedCloseDate: Date | string | null;
  value: number | string;
  /** Dias parado na etapa atual — vem de `opportunity_stage_history`. `null` = sem histórico. */
  daysInStage: number | null;
  lastContactAt: Date | string | null;
  ownerUserId: string | null;
}

/**
 * Dias parado numa etapa a partir dos quais o negócio é tratado como parado. Passou a ser
 * EXPORTADO no doc 21 Fase 3: o mesmo número decidia o fator de risco aqui, a lista "Negócios
 * parados" em `AnalyticsService` (onde estava escrito à mão como `21`) e agora o limite
 * desenhado no gráfico de espera por etapa. Três cópias do mesmo 21 é como um vira 30 sem que
 * os outros dois saibam — e a tela passaria a marcar em vermelho um conjunto de negócios
 * diferente do que a lista logo abaixo dela chama de parado.
 */
export const STALE_STAGE_DAYS = 21;
const SILENT_DAYS = 14;

export function assessOpportunityRisk(
  input: RiskInput,
  now: Date,
  /** Dia de hoje no fuso da organização (`diaDaOrganizacao`). */
  hoje: string,
): { severity: RiskSeverity; score: number; factors: RiskFactor[] } {
  const factors: RiskFactor[] = [];

  for (const risk of input.risks ?? []) {
    factors.push({ key: "risco_declarado", label: `Risco declarado: ${risk}`, weight: 2 });
  }
  if (!input.nextAction) {
    factors.push({ key: "sem_proxima_acao", label: "Sem próxima ação definida", weight: 2 });
  }
  const overdueDays = diasDeAtrasoDoFechamento(input.expectedCloseDate, hoje);
  if (input.expectedCloseDate === null) {
    factors.push({
      key: "sem_data_fechamento",
      label: "Sem data prevista de fechamento",
      weight: 1,
    });
  } else if (overdueDays > 0) {
    factors.push({
      key: "fechamento_vencido",
      label: `Data de fechamento vencida há ${overdueDays} dia(s)`,
      weight: 3,
    });
  }
  if (input.daysInStage !== null && input.daysInStage >= STALE_STAGE_DAYS) {
    factors.push({
      key: "parada_na_etapa",
      label: `Parada na mesma etapa há ${Math.floor(input.daysInStage)} dias`,
      weight: 2,
    });
  }
  if (input.lastContactAt !== null) {
    const silentDays = (now.getTime() - new Date(input.lastContactAt).getTime()) / 86_400_000;
    if (silentDays >= SILENT_DAYS) {
      factors.push({
        key: "silencio",
        label: `Sem contato registrado há ${Math.floor(silentDays)} dias`,
        weight: 2,
      });
    }
  }
  if (input.ownerUserId === null) {
    factors.push({ key: "sem_responsavel", label: "Sem responsável atribuído", weight: 3 });
  }

  const score = factors.reduce((sum, f) => sum + f.weight, 0);
  const severity: RiskSeverity =
    score >= 7 ? "critico" : score >= 4 ? "alto" : score >= 2 ? "medio" : "baixo";
  return { severity, score, factors };
}

/** O que o motor lê de uma oportunidade listada. */
export interface OportunidadeAvaliavel extends Omit<RiskInput, "daysInStage"> {
  id: string;
}

/**
 * UMA regra de "em risco" para todas as telas (comparação de 24/12: Oportunidades dizia 98 e
 * Relatórios 25, cada um com a sua conta). Em risco = o motor acima dá severidade além de "baixo".
 */
export function avaliarAbertas<T extends OportunidadeAvaliavel>(
  abertas: T[],
  transicoes: { opportunityId: string; changedAt: Date | string }[],
  now: Date,
  hoje: string,
) {
  const ultimaMudanca = new Map<string, Date>();
  for (const t of transicoes) ultimaMudanca.set(t.opportunityId, new Date(t.changedAt));
  return abertas.map((oportunidade) => {
    const mudou = ultimaMudanca.get(oportunidade.id);
    const daysInStage = mudou ? (now.getTime() - mudou.getTime()) / 86_400_000 : null;
    return {
      oportunidade,
      daysInStage,
      avaliacao: assessOpportunityRisk({ ...oportunidade, daysInStage }, now, hoje),
    };
  });
}

export function contarEmRisco(
  abertas: OportunidadeAvaliavel[],
  transicoes: { opportunityId: string; changedAt: Date | string }[],
  now: Date,
  hoje: string,
): number {
  return avaliarAbertas(abertas, transicoes, now, hoje).filter(
    (a) => a.avaliacao.severity !== "baixo",
  ).length;
}

export type QualityIssueKind =
  | "oportunidade_sem_proxima_acao"
  | "oportunidade_sem_responsavel"
  | "oportunidade_sem_data_fechamento"
  | "pessoa_sem_telefone"
  | "lead_ambiguo"
  | "empresa_sem_grupo"
  | "empresa_cnpj_irregular"
  | "empresa_sem_enriquecimento";

export interface QualityIssueMeta {
  kind: QualityIssueKind;
  label: string;
  description: string;
  severity: RiskSeverity;
  /** A ação em lote que resolve (ou encaminha) este tipo. `null` = só correção individual. */
  bulkAction: "criar_tarefa" | "atribuir_responsavel" | null;
  /** Entidade alvo — define para onde o link leva e o que a ação em lote sabe fazer. */
  entity: "opportunity" | "person" | "lead" | "company";
}

/**
 * A severidade por tipo é fixa e declarada aqui (não calculada por linha) porque descreve a
 * NATUREZA do problema. CNPJ irregular é alto em qualquer empresa: não se fatura contra CNPJ
 * baixado — foi exatamente o que a Fase 4 apontou ao passar `companies.registration_status`
 * para coluna escalar (§2 Fase 5, ajuste 1). Pessoa sem telefone é baixo: incomoda, não impede.
 * O impacto FINANCEIRO, esse sim, é calculado por linha, somando o valor real em risco.
 */
export const QUALITY_ISSUE_CATALOG: Record<QualityIssueKind, QualityIssueMeta> = {
  empresa_cnpj_irregular: {
    kind: "empresa_cnpj_irregular",
    label: "CNPJ em situação irregular",
    description:
      "A Receita reporta situação cadastral irregular (baixada, suspensa, inapta ou nula). Não se fatura contra um CNPJ nessa situação — negócio aberto com esta empresa está em risco jurídico, não só comercial.",
    severity: "alto",
    bulkAction: "criar_tarefa",
    entity: "company",
  },
  oportunidade_sem_responsavel: {
    kind: "oportunidade_sem_responsavel",
    label: "Oportunidade sem responsável",
    description: "Ninguém é cobrado por ela, e ela não aparece na lista de nenhum vendedor.",
    severity: "alto",
    bulkAction: "atribuir_responsavel",
    entity: "opportunity",
  },
  oportunidade_sem_proxima_acao: {
    kind: "oportunidade_sem_proxima_acao",
    label: "Oportunidade sem próxima ação",
    description: "Negócio aberto sem passo seguinte definido — é como o pipeline para sem avisar.",
    severity: "medio",
    bulkAction: "criar_tarefa",
    entity: "opportunity",
  },
  oportunidade_sem_data_fechamento: {
    kind: "oportunidade_sem_data_fechamento",
    label: "Oportunidade sem data prevista",
    description: "Sem data prevista, o negócio não entra em nenhuma previsão de período.",
    severity: "medio",
    bulkAction: "criar_tarefa",
    entity: "opportunity",
  },
  lead_ambiguo: {
    kind: "lead_ambiguo",
    label: "Lead com correspondência ambígua",
    description:
      "O lead casou com mais de um cadastro e ninguém decidiu qual é — seguir assim duplica empresa ou pessoa.",
    severity: "medio",
    bulkAction: null,
    entity: "lead",
  },
  empresa_sem_grupo: {
    kind: "empresa_sem_grupo",
    label: "Empresa sem grupo econômico",
    description:
      "Sem grupo, a visão consolidada da conta e o cross-sell entre coligadas não existem.",
    severity: "baixo",
    bulkAction: null,
    entity: "company",
  },
  empresa_sem_enriquecimento: {
    kind: "empresa_sem_enriquecimento",
    label: "Empresa nunca enriquecida",
    description:
      "Nenhum dado externo foi trazido para esta empresa — porte, faturamento e decisores seguem em branco.",
    severity: "baixo",
    bulkAction: null,
    entity: "company",
  },
  pessoa_sem_telefone: {
    kind: "pessoa_sem_telefone",
    label: "Pessoa sem telefone",
    description: "Contato só por e-mail reduz a chance de resposta e impede WhatsApp.",
    severity: "baixo",
    bulkAction: null,
    entity: "person",
  },
};

export const SEVERITY_ORDER: Record<RiskSeverity, number> = {
  critico: 0,
  alto: 1,
  medio: 2,
  baixo: 3,
};
