import { rotuloDe, textoLegivel, TIPO_DE_EMPRESA_LABEL } from "../../shared/rotulos.js";

/** Nome em português de cada coluna que a comparação de duplicatas mostra. */
export const NOME_DO_CAMPO: Record<string, string> = {
  name: "Nome",
  legal_name: "Razão social",
  trade_name: "Nome fantasia",
  tax_id: "CNPJ",
  cnpj_root: "Raiz do CNPJ",
  domain: "Site",
  sector: "Setor",
  segment: "Segmento",
  type: "Tipo",
  owner_user_id: "Responsável",
  relationship_status: "Relacionamento",
  potential: "Potencial",
  last_interaction_at: "Última interação",
  last_interaction_summary: "Resumo da última interação",
  next_action: "Próxima ação",
  origin: "Origem",
  tags: "Marcadores",
  economic_group_id: "Grupo econômico",
  partners: "Sócios",
  cnae_code: "CNAE",
  cnae_description: "Atividade",
  cnae_secondary: "Atividades secundárias",
  address: "Endereço",
  capital_social: "Capital social",
  company_size: "Porte",
  founded_at: "Fundação",
  phone: "Telefone",
  email: "E-mail",
  website: "Site",
  title: "Cargo",
  department: "Departamento",
  emails: "E-mails",
  phones: "Telefones",
  influence: "Influência",
  decision_role: "Papel na decisão",
  relationship_strength: "Força do relacionamento",
  status: "Situação",
  enrichment_source: "Origem dos dados complementares",
  enriched_at: "Dados complementados em",
  anonymized_at: "Anonimizado em",
  archived_at: "Arquivado em",
  deleted_at: "Excluído em",
  birth_date: "Nascimento",
  joined_company_at: "Entrada na empresa",
  linkedin_url: "Perfil profissional",
  photo_url: "Foto",
  social_links: "Outras redes",
  birth_day: "Dia do aniversário",
  birth_month: "Mês do aniversário",
  birthday_reminder: "Lembrete de aniversário",
  language: "Idioma",
  timezone: "Fuso horário",
  preferred_channel: "Canal preferido",
  notes: "Observações",
  assistant_name: "Assistente",
  assistant_phone: "Telefone do assistente",
  assistant_email: "E-mail do assistente",
  stance: "Posição",
  decision_level: "Nível de decisão",
  reports_to_person_id: "Responde a",
  registration_status: "Situação cadastral",
  legal_nature: "Natureza jurídica",
  is_strategic: "Conta estratégica",
  annual_revenue: "Faturamento anual",
  annual_revenue_min: "Faturamento anual, de",
  annual_revenue_max: "Faturamento anual, até",
  headcount: "Funcionários",
  headcount_min: "Funcionários, de",
  headcount_max: "Funcionários, até",
  business_size: "Faixa de porte",
  enrichment_sources: "Fontes dos dados complementares",
  enrichment_observed_at: "Dados observados em",
};

/** Nome do que é reatribuído, pela tabela. */
export const NOME_DO_VINCULO: Record<string, string> = {
  record_photos: "foto do cadastro",
  opportunities: "negócios",
  leads: "leads",
  activities: "atividades",
  tasks: "tarefas",
  communications: "conversas",
  documents: "documentos",
  meetings: "reuniões",
  economic_groups: "grupos econômicos",
  approvals: "aprovações",
  enrichment_runs: "buscas de dados",
  readai_meetings: "reuniões do Read.ai",
  account_objections: "objeções",
  company_enrichment_fields: "dados complementares",
  account_intelligence_snapshots: "análises da conta",
  account_health_snapshots: "histórico de saúde da conta",
  account_visits: "visitas recentes",
  company_people: "vínculos entre pessoas e empresas",
  economic_group_key_people: "pessoas-chave de grupo",
  opportunity_stakeholders: "participações em negócios",
  people: "pessoas que respondem a esta",
};

/** Colunas guardadas como código (`orgao-publico`, `em_negociacao`): viram texto. */
const CAMPOS_CODIFICADOS = new Set([
  "type",
  "status",
  "influence",
  "decision_role",
  "relationship_strength",
  "relationship_status",
  "potential",
  "stance",
  "decision_level",
  "preferred_channel",
  "origin",
]);

/**
 * Valor de coluna que precisa de tradução; `null` deixa a formatação geral da tela. Identificador
 * interno nunca aparece: o responsável vira o nome, os demais viram "Preenchido".
 */
export function valorTraduzido(
  campo: string,
  valor: unknown,
  pessoas: ReadonlyMap<string, string>,
): string | null {
  if (typeof valor !== "string" || !valor) return null;
  if (campo === "type") return rotuloDe(TIPO_DE_EMPRESA_LABEL, valor);
  if (CAMPOS_CODIFICADOS.has(campo)) return textoLegivel(valor);
  if (campo === "owner_user_id") return pessoas.get(valor) ?? "Preenchido";
  if (campo.endsWith("_id")) return "Preenchido";
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(valor)) {
    const [ano, mes, dia] = valor.slice(0, 10).split("-");
    return `${dia}/${mes}/${ano}`;
  }
  return null;
}
