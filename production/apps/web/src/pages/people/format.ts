import type { BadgeVariant } from "design-system";

/**
 * doc 12 Fase 4: mesmo rótulo do protótipo (`prototype/apps/web/src/pages/opportunities/format.ts`,
 * `STAKEHOLDER_ROLE_LABEL`) — a coluna "Papel de decisão" de Pessoas nunca foi religada em
 * produção, apesar do campo `decisionRole` já vir real da API desde a Fase 2 do Gate F.
 *
 * **Fase 4 do doc 14** — duas correções:
 *
 * 1. **O mapa estava incompleto.** `PERSON_DECISION_ROLES` (backend) tem 11 valores e este mapa
 *    tinha 6: `detrator`, `juridico`, `financeiro`, `consultor` e `desconhecido` caíam no
 *    fallback e apareciam como slug cru na tela.
 * 2. **`patrocinador` foi renomeado para "Patrocinador orçamentário"** (armadilha registrada no
 *    §4.2 do doc 14). A fase introduziu `stance` (postura), cujo conceito em inglês é
 *    justamente "sponsor" — ter "Patrocinador" nas duas colunas da mesma ficha, significando
 *    coisas diferentes, tornaria as duas ilegíveis. Papel na decisão ≠ atitude em relação a nós.
 *    Do outro lado, nenhum termo de `contact_stance` se chama "patrocinador": a escala vai de
 *    "Promotor" a "Opositor".
 */
export const DECISION_ROLE_LABEL: Record<string, string> = {
  "decisor-economico": "Decisor econômico",
  "decisor-tecnico": "Decisor técnico",
  comprador: "Comprador",
  usuario: "Usuário",
  influenciador: "Influenciador",
  patrocinador: "Patrocinador orçamentário",
  detrator: "Detrator",
  juridico: "Jurídico",
  financeiro: "Financeiro",
  consultor: "Consultor",
  desconhecido: "Desconhecido",
};

export function decisionRoleLabel(decisionRole: string | null): string {
  if (!decisionRole) return "—";
  return DECISION_ROLE_LABEL[decisionRole] ?? decisionRole;
}

/**
 * **Influência — grafia única** (§4.2 do doc 14). Havia duas em produção: `alta/media/baixa`
 * (persistida em `people.influence`, usada pela tela de Pessoas) e `alto/medio/baixo` (saída do
 * agente de inteligência de conta, usada pelo `AccountIntelligencePanel`).
 *
 * A unificação é feita **na leitura**, aqui: `normalizeInfluence` aceita as duas grafias e
 * devolve a canônica. Nenhum dado precisou ser reescrito — e o painel de IA, que recebe o valor
 * de um LLM e portanto pode variar, para de depender de o modelo ter escolhido a forma certa.
 */
const INFLUENCE_ALIASES: Record<string, "alta" | "media" | "baixa"> = {
  alta: "alta",
  alto: "alta",
  media: "media",
  medio: "media",
  média: "media",
  médio: "media",
  baixa: "baixa",
  baixo: "baixa",
};

export function normalizeInfluence(
  value: string | null | undefined,
): "alta" | "media" | "baixa" | null {
  if (!value) return null;
  return INFLUENCE_ALIASES[value.trim().toLowerCase()] ?? null;
}

const INFLUENCE_LABEL: Record<string, string> = {
  alta: "Influência alta",
  media: "Influência média",
  baixa: "Influência baixa",
};

const INFLUENCE_VARIANT: Record<string, BadgeVariant> = {
  alta: "success",
  media: "warning",
  baixa: "inactive",
};

export function influenceBadge(
  value: string | null | undefined,
): { label: string; variant: BadgeVariant } | null {
  const normalized = normalizeInfluence(value);
  if (!normalized) return null;
  return { label: INFLUENCE_LABEL[normalized]!, variant: INFLUENCE_VARIANT[normalized]! };
}

/**
 * **Postura** (D11) — campo NOVO da Fase 4, taxonomia `contact_stance`. Não confundir com o
 * papel de decisão: postura é a atitude da pessoa em relação a nós.
 *
 * `opositor` usa a variante de perigo de propósito: um opositor identificado numa conta é um
 * risco de negociação, e a ficha precisa mostrar isso com o mesmo peso de uma situação
 * cadastral irregular.
 */
const STANCE_LABEL: Record<string, string> = {
  promotor: "Promotor",
  favoravel: "Favorável",
  neutro: "Neutro",
  cetico: "Cético",
  opositor: "Opositor",
  desconhecido: "Postura desconhecida",
};

const STANCE_VARIANT: Record<string, BadgeVariant> = {
  promotor: "success",
  favoravel: "success",
  neutro: "inactive",
  cetico: "warning",
  opositor: "danger",
  desconhecido: "inactive",
};

export function stanceBadge(
  value: string | null | undefined,
): { label: string; variant: BadgeVariant } | null {
  if (!value) return null;
  const label = STANCE_LABEL[value];
  if (!label) return { label: value, variant: "inactive" };
  return { label, variant: STANCE_VARIANT[value] ?? "inactive" };
}

/** Força do relacionamento — coluna que existia no schema e nunca era usada (escopo 5). */
const RELATIONSHIP_LABEL: Record<string, string> = {
  forte: "Relação forte",
  media: "Relação média",
  fraca: "Relação fraca",
};

export function relationshipStrengthLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return RELATIONSHIP_LABEL[value] ?? value;
}

export const PREFERRED_CHANNEL_LABEL: Record<string, string> = {
  email: "E-mail",
  telefone: "Telefone",
  whatsapp: "WhatsApp",
  linkedin: "LinkedIn",
  presencial: "Presencial",
};
