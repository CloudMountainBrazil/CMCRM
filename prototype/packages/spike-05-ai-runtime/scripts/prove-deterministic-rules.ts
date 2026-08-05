import { evaluateLeadReassignRule, evaluateSlaAlertRule } from "../src/rules/leadReassignRule.js";

// Prova a decisão fechada em 04/08/2026 (doc07 §2.19): regras determinísticas leves rodam ao
// lado dos 7 agentes de IA, não substituídas por eles - sem nenhuma chamada de modelo aqui, de
// propósito. org-acme tem opp-2 com 19 dias sem contato (ver src/tools/crm-tools.ts).
async function main() {
  console.log("=== regra: reatribuição de lead sem contato há X dias (threshold=14) ===");
  const reassignments = evaluateLeadReassignRule("org-acme", 14);
  console.log(reassignments);
  if (reassignments.length !== 1 || reassignments[0]!.opportunityId !== "opp-2") {
    throw new Error("Regra de reatribuição não identificou o lead esperado (opp-2, 19 dias).");
  }

  console.log("\n=== regra: alerta de SLA (sla=7 dias) ===");
  const slaAlerts = evaluateSlaAlertRule("org-acme", 7);
  console.log(slaAlerts);
  if (slaAlerts.length !== 1 || slaAlerts[0]!.opportunityId !== "opp-2") {
    throw new Error("Regra de SLA não identificou o alerta esperado.");
  }

  console.log("\nAmbas as regras rodaram sem nenhuma chamada de IA - previsíveis e auditáveis por design.");
  console.log("Handoff possível: o resultado acima poderia virar o userMessage de entrada para um agente de qualificação decidir a PRÓXIMA AÇÃO, sem que a regra em si seja substituída pela IA.");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
