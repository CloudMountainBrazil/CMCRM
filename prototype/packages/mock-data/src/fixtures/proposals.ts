import type { Proposal } from "../types";

/*
 * Doc 01 §7.14 — Proposta. Só a Expansão Data Center (Atlas Engenharia) tem
 * `latestProposalSummary` real ("Proposta v3 enviada", `opportunities.ts`,
 * doc 08 item 46) — a única oportunidade do dataset com histórico de
 * proposta o suficiente para modelar um registro real, em vez de inventar
 * propostas para as outras 11 sem lastro nenhum (mesma disciplina do item
 * 46: "abrir proposta" nas demais mostra ausência honesta, não dado
 * genérico).
 */
export const proposals: Proposal[] = [
  {
    id: "proposal-expansao-datacenter-v3",
    opportunityId: "opp-expansao-datacenter",
    version: 3,
    status: "enviada",
    value: 850000,
    currency: "BRL",
    validUntil: "2026-08-15",
    items: [
      {
        productId: "product-expansao-dc-modular",
        description: "Expansão de Data Center Modular — módulo adicional",
        quantity: 1,
        unitPrice: 850000,
        value: 850000,
      },
    ],
    conditions: "Pagamento em 3 parcelas; instalação em até 60 dias após aceite.",
    documentName: "Proposta_AtlasEngenharia_ExpansaoDC_v3.pdf",
    responsibleUserId: "user-alvaro",
    sentAt: "2026-07-24T16:00:00.000Z",
    history: [
      { at: "2026-07-10T14:00:00.000Z", label: "Versão 1 enviada" },
      { at: "2026-07-18T11:00:00.000Z", label: "Versão 2 enviada após revisão de escopo" },
      { at: "2026-07-24T16:00:00.000Z", label: "Versão 3 enviada após revisão de cláusula de SLA" },
    ],
  },
];
