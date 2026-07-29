import type { Lead } from "../types";

// Doc 05 §6.7 — os dois contatos via WhatsApp citados na seção de
// Comunicações também existem como Lead (doc 01 §7.7): a entrada
// desconhecida ainda não convertida e o lead já qualificado.
export const leads: Lead[] = [
  {
    id: "lead-whatsapp-desconhecido",
    origin: "whatsapp",
    status: "novo",
    channelHandle: "+55 11 96543-2210",
    message: "Boa tarde, vocês fazem orçamento para climatização de data center?",
    createdAt: "2026-07-27T16:40:00.000Z",
    // Sem correspondência definida no cenário padrão — o cenário
    // "dados-ambiguos" popula `ambiguousMatches` para demonstrar o caso.
  },
  {
    id: "lead-whatsapp-qualificado",
    contactName: "Equipe de suprimentos — Serra Azul Energia",
    origin: "whatsapp",
    status: "qualificado",
    channelHandle: "+55 62 99123-4477",
    message: "Recebemos indicação de vocês para o projeto de diagnóstico energético. Podemos agendar?",
    createdAt: "2026-07-25T09:15:00.000Z",
    ownerUserId: "user-bruno",
    convertedCompanyId: "company-serra-azul",
    convertedOpportunityId: "opp-serra-azul",
  },
];
