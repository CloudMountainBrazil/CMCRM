import type { LeadScoreSeverity } from "../../api/leads.js";

/**
 * CRM-L9: nome da faixa da pontuação (lead-score.ts da API: quente >= 55, neutro 50–54, frio < 50)
 * em português de vendedor. O "neutro" do código aparece como "Morno". Texto, não só cor.
 */
export const SCORE_FAIXA_LABEL: Record<LeadScoreSeverity, string> = {
  quente: "Quente",
  neutro: "Morno",
  frio: "Frio",
};
