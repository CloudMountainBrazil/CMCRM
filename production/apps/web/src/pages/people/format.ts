/**
 * doc 12 Fase 4: mesmo rótulo do protótipo (`prototype/apps/web/src/pages/opportunities/format.ts`,
 * `STAKEHOLDER_ROLE_LABEL`) — a coluna "Papel de decisão" de Pessoas nunca foi religada em
 * produção, apesar do campo `decisionRole` já vir real da API desde a Fase 2 do Gate F.
 */
export const DECISION_ROLE_LABEL: Record<string, string> = {
  "decisor-economico": "Decisor econômico",
  "decisor-tecnico": "Decisor técnico",
  comprador: "Comprador",
  usuario: "Usuário",
  influenciador: "Influenciador",
  patrocinador: "Patrocinador",
};

export function decisionRoleLabel(decisionRole: string | null): string {
  if (!decisionRole) return "—";
  return DECISION_ROLE_LABEL[decisionRole] ?? decisionRole;
}
