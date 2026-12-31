/**
 * Catálogo de tipos de dado sujeitos a política de retenção (Fase 1 do doc 14, LGPD).
 * Compartilhado entre a API (que lista/edita as políticas em Administração) e o worker do
 * Temporal (que executa a varredura) — uma lista só, para os dois lados nunca divergirem
 * sobre o que existe.
 *
 * **A trilha de auditoria não entra aqui**: não se apaga (decisão do dono, 14/12/2026).
 *
 * **Regra**: um tipo só entra aqui se a varredura souber apagá-lo por completo, incluindo o
 * que estiver fora do Postgres (arquivo em storage). Tipo que a varredura não apaga de fato
 * não aparece na tela — prometer retenção que não acontece é pior do que não oferecer.
 *
 * Os prazos padrão são ponto de partida editável pelo admin (as conversas não têm nenhum, R11-04),
 * e toda política nasce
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
 * `photo_url`, `linkedin_url`, `notes` e os três campos do assistente, além de ocultar o dado na trilha
 * de auditoria do titular. Criar aqui um tipo "contatos" com prazo em dias prometeria um expurgo
 * automático que não existe — pior que não oferecer (doc 14 §1.2 princípio 5).
 */
export interface RetentionDataType {
  key: string;
  label: string;
  description: string;
  /** `null`: sem sugestão. O campo fica vazio até o administrador definir o prazo. */
  defaultDays: number | null;
  /** Apaga também objeto em storage de arquivo, não só a linha. */
  hasStoredFiles?: boolean;
}

export const RETENTION_DATA_TYPES: readonly RetentionDataType[] = [
  {
    key: "communications",
    label: "Comunicações (e-mail e WhatsApp)",
    description:
      "Conversas, mensagens e anexos trocados com contatos. Contém dado pessoal de terceiros.",
    defaultDays: 1095,
  },
  /** R11-04: conversa de negócio (Comercial e pré-vendas). A idade é a de cada mensagem. */
  {
    key: "opportunity_messages",
    label: "Conversas das oportunidades",
    description:
      "Mensagens e anexos trocados com o pré-vendas em cada negócio. Separado das comunicações com contatos.",
    defaultDays: null,
    hasStoredFiles: true,
  },
  /** R11-04: conversa privada ou de grupo da equipe. A idade é a de cada mensagem. */
  {
    key: "team_letters",
    label: "Mensagens da equipe",
    description:
      "Conversas privadas e de grupo entre usuários. Separado das conversas das oportunidades.",
    defaultDays: null,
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
    label: "Execuções de IA (passo a passo e custo)",
    description:
      "Entrada, saída e passo a passo de cada execução de agente — costuma conter trechos de dados de clientes.",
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
  /**
   * Fase 7 do doc 14 (migration 0057) — objeção de conta virou entidade real (antes só existia
   * dentro do JSON de `account_intelligence_snapshots`). Mesmo prazo de `meetings`/
   * `communications`: é dado que carrega percepção real sobre pessoas/negociação de terceiros.
   */
  {
    key: "account_objections",
    label: "Objeções de conta",
    description:
      "Objeções e preocupações reais levantadas por contatos, extraídas de reunião/e-mail ou digitadas à mão.",
    defaultDays: 1095,
  },
  /**
   * `ai_action_undo_log` — decisão registrada no commit desta fase: ENTRA no catálogo (não fica
   * de fora como `audit_log`/`ai_runs` já cobertos), com o MESMO prazo de `ai_runs` (365 dias) —
   * mesmo raciocínio: é trilha de execução da própria IA, não dado pessoal direto de terceiro,
   * mas não deve crescer para sempre. A alternativa descartada era deixar de fora citando
   * `ai_runs` como precedente "sem tipo de retenção próprio" — mas `ai_runs` JÁ TEM um tipo
   * (`key: "ai_runs"` acima); não haveria como justificar por que a trilha de undo, que é
   * estritamente mais nova e do mesmo tamanho de problema, ficaria sem.
   */
  {
    key: "ai_action_undo_log",
    label: "Trilha de desfazer ação de IA",
    description:
      "Um registro por sub-ação real executada por um agente de IA aprovado (tarefa, contato, objeção, mudança de etapa) — o que permite desfazer, não o dado de negócio em si.",
    defaultDays: 365,
  },
  /**
   * Doc 14 Fase 7 (migration 0058) — integração Read.ai. Mesma classe de `meetings`: dado
   * pessoal de quem participou da reunião (resumo, transcrição, participantes). Sem
   * `hasStoredFiles` — ao contrário de `meetings`, esta tabela não guarda arquivo de gravação
   * em storage, só texto/jsonb; a varredura de retenção apaga a linha e não precisa liberar
   * objeto nenhum.
   */
  {
    key: "readai_meetings",
    label: "Reuniões do Read.ai",
    description:
      "Resumo, transcrição, capítulos e participantes recebidos do Read.ai — antes ou depois de casados com empresa/oportunidade.",
    defaultDays: 1095,
  },
  /** Sem prazo sugerido (R11-04): quem define é o administrador. */
  {
    key: "radar_entries",
    label: "Editais do Radar sem lead",
    description:
      "Editais coletados que não viraram lead, com versões e os que aguardavam dados. A idade conta da última vez em que a fonte o mostrou.",
    defaultDays: null,
  },
  {
    key: "supplier_events",
    label: "Mensagens de portais de fornecedores",
    description:
      "Eventos já decididos e o registro das mensagens isoladas. Do que sustenta o certame fica o registro, sem o texto da mensagem. O que ainda espera decisão fica.",
    defaultDays: null,
  },
  {
    key: "document_reviews",
    label: "Rascunhos de revisão de documento",
    description: "O que foi revisado e não confirmado. O documento fica.",
    defaultDays: null,
  },
] as const;

export function findRetentionDataType(key: string): RetentionDataType | undefined {
  return RETENTION_DATA_TYPES.find((t) => t.key === key);
}
