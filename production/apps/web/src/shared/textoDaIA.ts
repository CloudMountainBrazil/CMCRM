import { AGENTE_LABEL } from "./rotulos.js";

/**
 * Texto escrito pela IA (resumo, evidência, motivo, risco) e mensagem de falha de processamento,
 * antes de ir para a tela. O prompt proíbe nome interno (CMCRM-038), mas o modelo às vezes
 * desobedece e o texto antigo já está gravado; nada é reescrito no banco, só na exibição.
 */
export const NOMES_DE_CAMPO: Readonly<Record<string, string>> = {
  assigneeName: "responsável",
  attendeeNames: "participantes",
  avgDaysCompleted: "média de dias concluídos",
  avgDaysCurrent: "média de dias na etapa",
  briefingActionItems: "próximos passos da reunião",
  briefingSummary: "resumo da reunião",
  byMonth: "por mês",
  byOrigin: "por origem",
  bySeller: "por vendedor",
  byStage: "por etapa",
  changedAt: "data da mudança",
  channelHandle: "contato",
  cnaeCode: "código de atividade",
  cnaeDescription: "atividade",
  companiesWithIrregularTaxId: "empresas com CNPJ irregular",
  companyId: "empresa",
  companyName: "empresa",
  companySize: "porte",
  contactEmail: "e-mail do contato",
  contactName: "nome do contato",
  contactPhone: "telefone do contato",
  conversionRate: "taxa de conversão",
  createdAt: "data de criação",
  daysAgo: "dias atrás",
  daysSinceCreated: "dias desde a criação",
  daysSinceLastContact: "dias sem contato",
  diasSemContato: "dias sem contato",
  decisionRole: "papel na decisão",
  discountPercent: "desconto",
  dueAt: "prazo",
  expectedCloseDate: "previsão de fechamento",
  fromEmail: "e-mail do remetente",
  fromName: "remetente",
  fromPhone: "telefone do remetente",
  lastContactAt: "último contato",
  lastMessageAt: "última mensagem",
  lastMessagePreview: "última mensagem",
  legalName: "razão social",
  legalNature: "natureza jurídica",
  lineTotal: "total do item",
  nextAction: "próxima ação",
  occurredAt: "data",
  openCount: "quantidade em aberto",
  openOpportunities: "negócios abertos",
  openOpportunitiesCount: "quantidade de negócios abertos",
  openValue: "valor em aberto",
  opportunitiesWithoutCloseDate: "negócios sem previsão de fechamento",
  opportunitiesWithoutProbability: "negócios sem probabilidade",
  opportunityId: "negócio",
  opportunityName: "negócio",
  opportunityStatus: "situação do negócio",
  ownerName: "responsável",
  ownerUserId: "responsável",
  periodEnd: "fim do período",
  periodStart: "início do período",
  pipelineId: "funil",
  productCategory: "categoria do produto",
  productName: "produto",
  proposalId: "proposta",
  registrationStatus: "situação cadastral",
  relationshipStrength: "força do relacionamento",
  sampleSize: "tamanho da amostra",
  scheduledAt: "data marcada",
  sentAt: "data de envio",
  shareOfPipeline: "participação no funil",
  stageName: "etapa",
  stageOrder: "ordem da etapa",
  stageProbability: "probabilidade da etapa",
  taxId: "CNPJ",
  topConcentration: "maior concentração",
  totalValue: "valor total",
  unitPrice: "preço unitário",
  weightedForecastValue: "previsão ponderada",
  winRate: "taxa de ganho",
  withoutCloseDate: "sem previsão de fechamento",
  withoutNextAction: "sem próxima ação",
  withoutOwner: "sem responsável",
  actionArgs: "dados da sugestão",
  actionType: "tipo de ação",
};

const CAMPOS = new RegExp(`\`?\\b(${Object.keys(NOMES_DE_CAMPO).join("|")})\\b\`?`, "g");
/** Ferramenta de agente (`get_opportunity`, `list_my_leads`, `query_…`, `search_…`). */
const FERRAMENTA = /`?\b(?:get|list|query|search|propose)_[a-z0-9_]+\b`?/g;
/** Qualquer outro identificador com "_" (coluna de banco, valor de enum). */
const COM_SUBLINHADO = /`?\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b`?/g;

/** "get_opportunity.daysSinceLastContact" → só o campo. */
const PREFIXO_DE_FERRAMENTA = /\b(?:get|list|query|search|propose)_[a-z0-9_]+\.(?=[a-zA-Z])/g;
/** `campo=valor` e `status='aberta'` viram "campo: valor". */
const ATRIBUICAO = new RegExp(
  `\\b(status|${Object.keys(NOMES_DE_CAMPO).join("|")})=['"]?([^'",;()\\s]+)['"]?`,
  "g",
);
const DATA_ISO = /\b(\d{4})-(\d\d)-(\d\d)(?:T[\d:.Z+-]*)?/g;
/** Identificador interno: não diz nada a quem lê. */
const ID_INTERNO = /(?: \(id )?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\)?/gi;
const AGENTES = new RegExp(
  `\\b(${Object.keys(AGENTE_LABEL)
    .filter((chave) => chave.includes("-"))
    .join("|")})\\b`,
  "g",
);

/** O destino de um link markdown é endereço, não texto: tirar o identificador dele quebra o link. */
const DESTINO_DE_LINK = /(\]\([^)\n]*\))/;

export function textoDaIA(texto: string): string {
  return texto
    .split(DESTINO_DE_LINK)
    .map((trecho, i) => (i % 2 === 1 ? trecho : limparTrecho(trecho)))
    .join("");
}

function limparTrecho(texto: string): string {
  return texto
    .replace(ID_INTERNO, "")
    .replace(AGENTES, (chave) => AGENTE_LABEL[chave] ?? chave)
    .replace(PREFIXO_DE_FERRAMENTA, "")
    .replace(ATRIBUICAO, (_, nome: string, valor: string) => {
      return `${NOMES_DE_CAMPO[nome] ?? "situação"}: ${valor}`;
    })
    .replace(DATA_ISO, "$3/$2/$1")
    .replace(FERRAMENTA, "consulta ao CRM")
    .replace(CAMPOS, (_, nome: string) => NOMES_DE_CAMPO[nome] ?? nome)
    .replace(COM_SUBLINHADO, (achado) => achado.replace(/`/g, "").replace(/_/g, " "));
}

/** Sinais de que a mensagem é de máquina, não de gente. */
const SINAIS_DE_MAQUINA: readonly RegExp[] = [
  /temporal|whisper|clamav|worker|activity|workflow/i,
  /ai-proxy|gateway|embedding|exception|error\b|fetch|timeout/i,
  /\bhttp\b|\b[45]\d\d\b/i,
  // Identificadores: ECONNREFUSED, MAIÚSCULAS_COM_SUBLINHADO, com_sublinhado e camelCase.
  /\bE[A-Z]{4,}\b/,
  /[A-Za-z]_[A-Za-z]/,
  /\b[a-z]+[A-Z][a-z]/,
];

export const FALHA_GENERICA =
  "Não foi possível concluir o processamento. Tente de novo; se continuar, avise o administrador.";

/** Mensagem de falha que vai para a tela: a de gente fica; a de máquina vira uma frase. */
export function textoDeFalha(mensagem: string | null | undefined, padrao = FALHA_GENERICA): string {
  if (!mensagem) return padrao;
  return SINAIS_DE_MAQUINA.some((sinal) => sinal.test(mensagem)) ? padrao : mensagem;
}
