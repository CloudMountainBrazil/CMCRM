import type { Person } from "../types";

// Doc 05 §6.4 — Pessoas da Atlas Engenharia.
export const people: Person[] = [
  {
    id: "person-carlos-mendes",
    name: "Carlos Mendes",
    title: "Diretor de Tecnologia",
    emails: ["carlos.mendes@atlasengenharia.com.br"],
    phones: ["+55 11 98888-1001"],
    influence: "alta",
    decisionRole: "decisor-tecnico",
    relationshipStrength: "forte",
    ownerUserId: "user-alvaro",
    lastInteractionAt: "2026-07-26T14:00:00.000Z",
    status: "ativo",
    companyLinks: [
      {
        companyId: "company-atlas-engenharia",
        title: "Diretor de Tecnologia",
        department: "Tecnologia",
        isCurrent: true,
        linkType: "funcionario",
      },
    ],
  },
  {
    id: "person-ana-lima",
    name: "Ana Lima",
    title: "Gerente de Compras",
    emails: ["ana.lima@atlasengenharia.com.br"],
    influence: "media",
    decisionRole: "comprador",
    relationshipStrength: "fraca",
    ownerUserId: "user-alvaro",
    status: "ativo",
    companyLinks: [
      {
        companyId: "company-atlas-engenharia",
        title: "Gerente de Compras",
        department: "Suprimentos",
        isCurrent: true,
        linkType: "funcionario",
      },
    ],
  },
  {
    id: "person-roberto-nunes",
    name: "Roberto Nunes",
    title: "Diretor Financeiro",
    emails: ["roberto.nunes@atlasengenharia.com.br"],
    influence: "alta",
    decisionRole: "decisor-economico",
    relationshipStrength: "media",
    ownerUserId: "user-alvaro",
    status: "ativo",
    companyLinks: [
      {
        companyId: "company-atlas-engenharia",
        title: "Diretor Financeiro",
        department: "Financeiro",
        isCurrent: true,
        linkType: "funcionario",
      },
    ],
  },
  {
    id: "person-juliana-silva",
    name: "Juliana Silva",
    title: "Engenheira de Projetos",
    emails: ["juliana.silva@atlasengenharia.com.br"],
    influence: "baixa",
    decisionRole: "usuario",
    relationshipStrength: "forte",
    ownerUserId: "user-alvaro",
    lastInteractionAt: "2026-07-24T10:00:00.000Z",
    status: "ativo",
    companyLinks: [
      {
        companyId: "company-atlas-engenharia",
        title: "Engenheira de Projetos",
        department: "Engenharia",
        isCurrent: true,
        linkType: "funcionario",
      },
    ],
  },
];
