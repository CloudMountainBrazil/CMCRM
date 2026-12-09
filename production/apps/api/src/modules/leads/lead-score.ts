/**
 * Pontuação determinística do LEAD e os fatores que a explicam (decisão do dono, 13/10/2026:
 * "número determinístico no banco, IA só na explicação" — a explicação em texto e a tela saem
 * em contrato separado; aqui só o número).
 *
 * ⚠ **Função pura, sem I/O, sem `new Date()` interno** — mesma disciplina de
 * `assessOpportunityRisk()` (analytics/risk-assessment.ts) e `assessAccountHealth()`
 * (account-intelligence/account-health.ts). Fica em `modules/leads/` e não em `analytics/`
 * porque, ao contrário do risco de oportunidade (cross-módulo: analytics/today/account-
 * intelligence), esta pontuação só tem sentido para a entidade `leads`, que já tem dono
 * (`LeadsService`).
 *
 * Base NEUTRA em 50, não 100: diferente de "saúde da conta" (que tem um estado ideal claro,
 * 100 = nada de errado), não há definição óbvia de "lead perfeito" da qual descontar. Score
 * sem fator nenhum não é elogio nem alerta, é ausência de sinal. Cada fator soma ou subtrai,
 * nunca os dois, e o resultado final é limitado a [0, 100].
 *
 * Os pesos são PROVISÓRIOS e ficam todos neste único objeto (`LEAD_SCORE_WEIGHTS`) de
 * propósito — decisão do agent-master, 13/10/2026, em cima da medição real registrada em
 * `/tmp/retorno-pontuacao-lead-cmcrm-13-10.txt` (tenant 30c1dade-538f-4626-91b1-9abe9b51f5c9,
 * 90 leads): os fatores que a medição mostrou NÃO SEREM MEDÍVEIS nesta base entram com peso
 * ZERO — declarados, não removidos — para que o mecanismo já exista e passe a discriminar
 * sozinho quando a base ganhar variância; ajustar peso então é mudar um número aqui, não
 * redesenhar a função. Cada fator abaixo diz se o peso foi MEDIDO, EMPRESTADO de lógica de
 * produto já existente, ou ZERO por falta de dado.
 */

export type LeadScoreSeverity = "frio" | "neutro" | "quente";

export interface LeadScoreFactor {
  key: string;
  label: string;
  weight: number;
}

export interface LeadScoreInput {
  origin: string;
  contactName: string | null;
  ownerUserId: string | null;
  /** `leads.ambiguous_matches` (jsonb) — array vazio ou `null` quando não há correspondência pendente. */
  ambiguousMatches: unknown;
}

export const LEAD_SCORE_WEIGHTS = {
  base: 50,

  /**
   * MEDIDO (relatório 13/10/2026, item 1.1, tenant 30c1dade-538f-4626-91b1-9abe9b51f5c9, n=90).
   * Taxa de conversão por origem variou de 14,3% (importacao, n=7) a 50% (formulario, n=14),
   * mas com n~10/grupo o intervalo de confiança binomial é largo o bastante para que a maior
   * parte da diferença não se distinga de ruído amostral. Por isso os pesos são pequenos
   * (±5), não a diferença bruta de ~36 pontos — e só entram nas pontas que o relatório
   * destacou (formulario/evento/api acima da média, importacao abaixo); o meio (manual,
   * whatsapp, indicacao, integracao, email) fica em 0 por não se destacar da média. Recalibrar
   * quando a base crescer.
   */
  byOrigin: {
    formulario: 5,
    evento: 5,
    api: 5,
    manual: 0,
    whatsapp: 0,
    indicacao: 0,
    integracao: 0,
    email: 0,
    importacao: -5,
  } as Record<string, number>,

  /**
   * MEDIDO e EXCLUÍDO (relatório item 1.5) — o único fator com amostra suficiente (n=90, os
   * 90 leads do tenant medido) para uma conclusão com confiança. corr(idade em dias,
   * conversão) = 0,008 (praticamente nula); a taxa de conversão por faixa de idade oscila
   * entre 33% e 46% sem nenhuma tendência. Fica declarado em 0, não removido: é o caso em que
   * a própria medição recomenda NÃO incluir o fator, e não só "ainda não dá para medir".
   */
  age: 0,

  /**
   * ZERO por não ser medível nesta base (relatório item 1.2): os 90/90 leads do tenant medido
   * têm `contact_name` preenchido — variância zero, nenhum exemplo negativo para medir a
   * diferença. Um peso aqui seria emprestado de lógica, não de dado; decisão do agent-master
   * (13/10/2026) é declarar zero até existir base real com variação.
   */
  contactName: { present: 0, absent: 0 },

  /**
   * ZERO por não ser medível nesta base (relatório item 1.3): os 90/90 leads do tenant medido
   * têm `owner_user_id` preenchido — mesma variância zero do fator anterior. Peso emprestado
   * seria o mesmo princípio de `assessAccountHealth` ("sem responsável", impacto 12) e
   * `assessOpportunityRisk` ("sem_responsavel", peso 3, o maior da lista) — mas sem dado local
   * que confirme, fica zero, declarado.
   */
  owner: { present: 0, absent: 0 },

  /**
   * ZERO por não ser medível nesta base (relatório item 1.4): 0/90 leads do tenant medido têm
   * `ambiguous_matches` não vazio. O catálogo já existente
   * (`QUALITY_ISSUE_CATALOG.lead_ambiguo`, analytics/risk-assessment.ts) classifica isso como
   * severidade "médio" por lógica de produto — fonte de onde um peso emprestado viria, se o
   * dono decidir incluir mesmo sem dado local. Por ora, zero, declarado.
   */
  ambiguousMatches: { penalty: 0 },
} as const;

/**
 * Cortes das classes. S-CRM-06 (L6, 09/12/2026): com o corte de "quente" em 65 a classe era
 * inalcançável — a única parcela medida é a origem (±5), logo o máximo real é base 50 + 5 = 55.
 * O menor ajuste que resolve é baixar o corte para o máximo real (55): lead de origem
 * formulario/evento/api (as pontas positivas medidas) vira "quente"; nada mais muda de classe.
 * Os pesos ficam como estão (medidos). CRM-L7 (09/12/2026): o mínimo real é 50 − 5 = 45 (origem
 * importacao, a ponta negativa medida), então o corte de "frio" em 35 também era inalcançável.
 * Menor ajuste coerente: o corte do meio sobe de 35 para 50 (a base neutra). Tabela final, com
 * a única parcela medida hoje (a origem, ±5):
 *   quente  ≥ 55     → origem formulario, evento ou api (50 + 5)
 *   neutro  50 a 54  → manual, whatsapp, indicacao, integracao, email e origem desconhecida (50)
 *   frio    < 50     → origem importacao (45)
 * Quando outros fatores ganharem peso (contato, responsável, ambiguidade), as faixas se
 * ampliam sem mudar de lugar. A nota é calculada em leitura, não há valor gravado.
 */
export const LEAD_SCORE_CUTS = { quente: 55, neutro: 50 } as const;

export function computeLeadScore(input: LeadScoreInput): {
  score: number;
  severity: LeadScoreSeverity;
  factors: LeadScoreFactor[];
} {
  const factors: LeadScoreFactor[] = [];

  const originWeight = LEAD_SCORE_WEIGHTS.byOrigin[input.origin] ?? 0;
  if (originWeight !== 0) {
    factors.push({
      key: `origem_${input.origin}`,
      label: `Origem: ${input.origin}`,
      weight: originWeight,
    });
  }

  const hasContactName = Boolean(input.contactName && input.contactName.trim() !== "");
  const contactNameWeight = hasContactName
    ? LEAD_SCORE_WEIGHTS.contactName.present
    : LEAD_SCORE_WEIGHTS.contactName.absent;
  if (contactNameWeight !== 0) {
    factors.push({
      key: hasContactName ? "contato_nomeado" : "contato_sem_nome",
      label: hasContactName ? "Contato tem nome registrado" : "Contato sem nome registrado",
      weight: contactNameWeight,
    });
  }

  const hasOwner = input.ownerUserId !== null;
  const ownerWeight = hasOwner ? LEAD_SCORE_WEIGHTS.owner.present : LEAD_SCORE_WEIGHTS.owner.absent;
  if (ownerWeight !== 0) {
    factors.push({
      key: hasOwner ? "responsavel_atribuido" : "sem_responsavel",
      label: hasOwner ? "Lead tem responsável atribuído" : "Lead sem responsável atribuído",
      weight: ownerWeight,
    });
  }

  const isAmbiguous = Array.isArray(input.ambiguousMatches) && input.ambiguousMatches.length > 0;
  if (isAmbiguous && LEAD_SCORE_WEIGHTS.ambiguousMatches.penalty !== 0) {
    factors.push({
      key: "lead_ambiguo",
      label: "Lead com correspondência ambígua pendente",
      weight: LEAD_SCORE_WEIGHTS.ambiguousMatches.penalty,
    });
  }

  const score = Math.max(
    0,
    Math.min(100, LEAD_SCORE_WEIGHTS.base + factors.reduce((sum, f) => sum + f.weight, 0)),
  );
  const severity: LeadScoreSeverity =
    score >= LEAD_SCORE_CUTS.quente
      ? "quente"
      : score >= LEAD_SCORE_CUTS.neutro
        ? "neutro"
        : "frio";

  return { score, severity, factors };
}
