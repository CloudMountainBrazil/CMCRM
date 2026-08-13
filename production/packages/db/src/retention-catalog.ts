/**
 * Catálogo de tipos de dado sujeitos a política de retenção (Fase 1 do doc 14, LGPD).
 * Compartilhado entre a API (que lista/edita as políticas em Administração) e o worker do
 * Temporal (que executa a varredura) — uma lista só, para os dois lados nunca divergirem
 * sobre o que existe.
 *
 * **Regra**: um tipo só entra aqui se a varredura souber apagá-lo por completo, incluindo o
 * que estiver fora do Postgres (arquivo em storage). Tipo que a varredura não apaga de fato
 * não aparece na tela — prometer retenção que não acontece é pior do que não oferecer.
 *
 * Os prazos padrão são ponto de partida editável pelo admin, e toda política nasce
 * **desligada** (migration 0038): nenhuma organização perde dado por causa de um default.
 *
 * ---
 * **Fase 4 do doc 14 — `people.birth_date` e os demais campos pessoais novos.** O escopo 5 pede
 * que a data de nascimento "entre na retenção da Fase 1". Ela **não** vira um tipo novo desta
 * lista, e a razão é a regra escrita acima: um tipo só entra aqui se a varredura souber apagá-lo
 * por completo. Uma pessoa não é apagável — `people.id` é FK de ~20 colunas de histórico, e é
 * exatamente por isso que a Fase 1 escolheu **anonimizar** em vez de excluir (`anonymized_at`).
 *
 * Então o caminho de conformidade da data de nascimento é o mesmo do nome e do e-mail: o direito
 * ao esquecimento (`PrivacyService.anonymizePerson`), que desde esta fase limpa `birth_date`,
 * `photo_url`, `linkedin_url`, `notes` e os três campos do assistente, além de redigir a trilha
 * de auditoria do titular. Criar aqui um tipo "contatos" com prazo em dias prometeria um expurgo
 * automático que não existe — pior que não oferecer (doc 14 §1.2 princípio 5).
 */
export interface RetentionDataType {
  key: string;
  label: string;
  description: string;
  defaultDays: number;
  /**
   * `audit_log` é imutável para a role da aplicação desde a migration 0013 — só a role
   * dedicada `cmcrm_retention` (migration 0038) tem DELETE. A varredura abre um pool próprio
   * para esses tipos.
   */
  privileged?: boolean;
  /** Apaga também objeto em storage de arquivo, não só a linha. */
  hasStoredFiles?: boolean;
}

export const RETENTION_DATA_TYPES: readonly RetentionDataType[] = [
  {
    key: "audit_log",
    label: "Trilha de auditoria",
    description:
      "Registro imutável de quem alterou o quê. Prazo longo por padrão: é a prova de conformidade da própria organização.",
    defaultDays: 1825,
    privileged: true,
  },
  {
    key: "communications",
    label: "Comunicações (e-mail e WhatsApp)",
    description:
      "Threads, mensagens e anexos trocados com contatos. Contém dado pessoal de terceiros.",
    defaultDays: 1095,
  },
  {
    key: "meetings",
    label: "Reuniões, gravações e transcrições",
    description:
      "Inclui o arquivo de áudio e a transcrição — dado pessoal de quem participou da conversa.",
    defaultDays: 1095,
    hasStoredFiles: true,
  },
  {
    key: "documents",
    label: "Documentos anexados",
    description: "Arquivos enviados às contas e oportunidades, com o conteúdo indexado para busca.",
    defaultDays: 1825,
    hasStoredFiles: true,
  },
  {
    key: "calendar_events",
    label: "Eventos de calendário sincronizados",
    description: "Agenda espelhada das contas Google/Microsoft conectadas.",
    defaultDays: 730,
  },
  {
    key: "ai_runs",
    label: "Execuções de IA (trace e custo)",
    description:
      "Entrada, saída e trace de cada execução de agente — costuma conter trechos de dados de clientes.",
    defaultDays: 365,
  },
  {
    key: "copilot_conversations",
    label: "Conversas do copiloto",
    description: "Histórico de perguntas e respostas do copiloto por usuário.",
    defaultDays: 365,
  },
  {
    key: "notifications",
    label: "Notificações",
    description: "Avisos do sino. Operacional e de vida curta.",
    defaultDays: 180,
  },
] as const;

export function findRetentionDataType(key: string): RetentionDataType | undefined {
  return RETENTION_DATA_TYPES.find((t) => t.key === key);
}
