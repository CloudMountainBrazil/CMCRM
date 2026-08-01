import type { Product } from "../types";

/*
 * Doc 01 §7.12 — biblioteca de produtos/serviços da CloudMountain Solutions
 * Brasil (doc 05 §6.1). Sem catálogo real no doc 01/05 (nenhuma seção
 * dedicada a Produtos, mesmo motivo da Fase 13 não ter wireframe próprio):
 * os 6 itens abaixo são derivados das próprias oportunidades reais do
 * dataset (`opportunities.ts`) e do lead real do WhatsApp (`leads.ts`), não
 * inventados sem lastro — cada produto tem pelo menos uma oportunidade ou
 * lead real que o referencia.
 */
export const products: Product[] = [
  {
    id: "product-expansao-dc-modular",
    code: "PRD-DC-EXP",
    name: "Expansão de Data Center Modular",
    description: "Módulos adicionais de capacidade computacional e elétrica para data centers em operação.",
    category: "Infraestrutura de TI",
    manufacturer: "CloudMountain Solutions",
    unit: "projeto",
    referencePrice: 850000,
    currency: "BRL",
    status: "ativo",
    tags: ["data center", "expansão"],
  },
  {
    id: "product-cftv-corporativo",
    code: "PRD-CFTV",
    name: "Sistema de CFTV Corporativo",
    description: "Câmeras, gravação e monitoramento centralizado para plantas industriais e sedes administrativas.",
    category: "Segurança",
    manufacturer: "CloudMountain Solutions",
    unit: "projeto",
    referencePrice: 210000,
    currency: "BRL",
    status: "ativo",
    tags: ["segurança", "renovação"],
  },
  {
    id: "product-backbone-fibra",
    code: "PRD-BACKBONE",
    name: "Backbone de Fibra Óptica",
    description: "Rede backbone dedicada de alta capacidade para operadoras e grandes consumidores de dados.",
    category: "Telecom e Redes",
    manufacturer: "CloudMountain Solutions",
    unit: "contrato",
    referencePrice: 640000,
    currency: "BRL",
    status: "ativo",
    tags: ["telecom", "fibra"],
  },
  {
    id: "product-climatizacao-dc",
    code: "PRD-CLIMA-DC",
    name: "Climatização de Data Center",
    description: "Projeto e instalação de climatização de precisão para salas de equipamentos.",
    category: "Infraestrutura e Climatização",
    manufacturer: "CloudMountain Solutions",
    unit: "projeto",
    referencePrice: 180000,
    currency: "BRL",
    status: "ativo",
    tags: ["climatização", "data center"],
  },
  {
    id: "product-diagnostico-energetico",
    code: "PRD-DIAG-ENERGIA",
    name: "Diagnóstico Energético",
    description: "Levantamento e relatório de eficiência energética de plantas industriais.",
    category: "Serviços",
    manufacturer: "CloudMountain Solutions",
    unit: "serviço",
    referencePrice: 45000,
    currency: "BRL",
    status: "ativo",
    tags: ["energia", "diagnóstico"],
  },
  {
    id: "product-suporte-tecnico-anual",
    code: "PRD-SUPORTE",
    name: "Suporte Técnico Anual",
    description: "Contrato anual de suporte e manutenção preventiva sobre soluções já instaladas.",
    category: "Serviços",
    manufacturer: "CloudMountain Solutions",
    unit: "contrato anual",
    referencePrice: 96000,
    currency: "BRL",
    status: "ativo",
    tags: ["suporte", "recorrente"],
  },
];
