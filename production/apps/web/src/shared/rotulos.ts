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
};

export const TIPO_ALVO_LABEL: Record<string, string> = {
  lead: "Lead",
  opportunity: "Oportunidade",
  company: "Empresa",
  none: "Sem alvo",
};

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
