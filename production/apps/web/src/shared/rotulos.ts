/**
 * Rótulos pt-BR de valores técnicos que a API devolve (e que NÃO mudam: o valor gravado e o
 * contrato continuam os mesmos). Um só lugar para as telas de IA e auditoria — antes, cada tela
 * tinha o seu mapa e as demais mostravam a chave crua.
 */

/**
 * Agentes de IA. "Gestor Comercial" também é nome de perfil de acesso (D-10): o agente leva o
 * prefixo "Agente" na exibição para as duas coisas não se confundirem.
 */
export const AGENTE_LABEL: Record<string, string> = {
  copiloto: "Copiloto",
  "assistente-comercial": "Assistente Comercial",
  "qualidade-crm": "Qualidade do CRM",
  comunicacao: "Comunicação",
  reunioes: "Reuniões",
  "gestor-comercial": "Agente Gestor Comercial",
  "inteligencia-oportunidade": "Inteligência de Oportunidade",
  "inteligencia-conta": "Inteligência de Conta",
  "analise-ia": "Análise de IA",
  "sistema:briefing-reuniao": "Resumo de reunião",
  "sistema:embeddings-documento": "Preparo de documento para busca",
  "sistema:enriquecimento-edital": "Leitura de edital",
  "sistema:explicacao-pontuacao-lead": "Explicação da nota do lead",
  "sistema:ficha-presales": "Ficha para o CMPCP",
  "sistema:ocr-cnpj": "Leitura de cartão CNPJ",
  "sistema:transcricao-reuniao": "Transcrição de reunião",
};

export const TIPO_ALVO_LABEL: Record<string, string> = {
  lead: "Lead",
  opportunity: "Oportunidade",
  company: "Empresa",
  document: "Documento",
  meeting: "Reunião",
  proposal: "Proposta",
  person: "Pessoa",
  none: "Sem alvo",
};

export type AutorDaExecucao = "tudo" | "pessoas" | "sistema";

export const AUTOR_DA_EXECUCAO_OPTIONS = [
  { value: "tudo", label: "Tudo" },
  { value: "pessoas", label: "Pedidas por pessoas" },
  { value: "sistema", label: "Automáticas" },
];

/** O que uma pessoa pediu vem antes do que a máquina fez sozinha; dentro de cada grupo, a ordem da lista. */
export function porAutor<T extends { createdByUserId: string | null }>(
  execucoes: T[],
  autor: AutorDaExecucao,
): T[] {
  const pessoas = execucoes.filter((e) => e.createdByUserId);
  const sistema = execucoes.filter((e) => !e.createdByUserId);
  if (autor === "pessoas") return pessoas;
  if (autor === "sistema") return sistema;
  return [...pessoas, ...sistema];
}

export const MODO_EXECUCAO_LABEL: Record<string, string> = {
  dry_run: "Simulação",
  teste_real: "Teste real",
  real: "Real",
};

export const ORIGEM_GATILHO_LABEL: Record<string, string> = {
  manual: "Manual",
  scheduled: "Agendada",
  event: "Por evento",
  automation: "Automação",
};

export function textoLegivel(chave: string): string {
  const texto = chave.replace(/[-_]+/g, " ").trim();
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : chave;
}

/** Rótulo do mapa; chave desconhecida vira texto legível, nunca o identificador cru. */
export function rotuloDe(mapa: Record<string, string>, chave: string | null | undefined): string {
  if (!chave) return "—";
  return mapa[chave] ?? textoLegivel(chave);
}

/** Situação de uma execução de IA (`ai_runs.status`), no mesmo texto das telas de administração. */
export const STATUS_EXECUCAO_LABEL: Record<string, string> = {
  em_execucao: "Em execução",
  concluido: "Concluído",
  aguardando_aprovacao: "Aguardando aprovação",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
  executado: "Executado",
  falha_execucao: "Falha na execução do efeito",
  falha: "Falha",
  sem_provedor: "Sem provedor de IA",
  orcamento_excedido: "Orçamento excedido",
  abandonada: "Abandonada",
};

/** Aviso quando a geração termina sem concluir e o servidor não mandou mensagem própria. */
export function mensagemGeracaoNaoConcluida(status: string | null | undefined): string {
  return `A geração terminou sem concluir (situação: ${rotuloDe(STATUS_EXECUCAO_LABEL, status)}).`;
}

export const TIPO_DE_EMPRESA_LABEL: Record<string, string> = {
  prospect: "Prospecto",
  cliente: "Cliente",
  parceiro: "Parceiro",
  distribuidor: "Distribuidor",
  integrador: "Integrador",
  fornecedor: "Fornecedor",
  concorrente: "Concorrente",
  "orgao-publico": "Órgão público",
  inativa: "Inativa",
};
