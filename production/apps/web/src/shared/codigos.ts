/**
 * Rótulo de todo CÓDIGO que o sistema grava e uma tela mostra: tipo de aviso, evento de gatilho,
 * evento da demanda, comando do CMSaaS, tipo de objeto. Um lugar só. A linha gravada não muda.
 * `codigos.test.ts` percorre o código da API e do worker e falha quando um tipo novo não está aqui.
 */
import { AGENTE_LABEL, TIPO_ALVO_LABEL, TIPO_DE_EMPRESA_LABEL } from "./rotulos.js";

export const CODIGO_SEM_NOME = "Tipo sem nome cadastrado";

export const CODIGO_LABEL: Record<string, string> = {
  ...AGENTE_LABEL,
  ...TIPO_ALVO_LABEL,
  ...TIPO_DE_EMPRESA_LABEL,

  // tipo de objeto, no singular (`source_type`, `entity_type`, `kind`)
  presales_demand: "Demanda de CMPCP",
  privacy_request: "Pedido do titular de dados",
  permission_profile: "Perfil de permissão",
  integration_connection: "Conexão de integração",
  email: "E-mail",
  documento: "Documento",
  reuniao: "Reunião",
  proposta: "Proposta",
  aprovacao: "Aprovação",
  comunicacao: "Comunicação",
  pessoa: "Pessoa",
  usuario: "Usuário",
  team: "Equipe",
  team_manager: "Gestor de equipe",
  org_admin: "Administrador da Organização",
  standard: "Oportunidade comum",
  addendum: "Aditivo",

  // avisos (`notifications.kind`)
  analise_agendada_sem_permissao: "Análise agendada sem permissão",
  aprovacao_decidida: "Aprovação decidida",
  aprovacao_escalada: "Aprovação escalada",
  aprovacao_pendente: "Aprovação pendente",
  cmiam_acesso_administrativo: "Acesso administrativo pelo CMIaM",
  comunicacao_inbound: "Mensagem recebida",
  contato_novo: "Contato novo",
  contingency_code_used: "Código de contingência usado",
  digest_canal_indisponivel: "Resumo diário sem canal de envio",
  empresa_cnpj_irregular: "Empresa com CNPJ irregular",
  empresa_sem_enriquecimento: "Empresa sem dados complementares",
  empresa_sem_grupo: "Empresa sem grupo econômico",
  esquecimento: "Esquecimento de dados",
  exportacao: "Exportação dos dados",
  integracao_sync: "Sincronização de integração",
  lacuna_funil: "Lacuna no funil",
  lead_ambiguo: "Lead a conferir",
  licenca: "Licença",
  licitacao: "Licitação",
  observacao_ia: "Observação da IA",
  oportunidade_parada: "Oportunidade parada",
  oportunidade_responsavel: "Responsável pela oportunidade",
  oportunidade_sem_data_fechamento: "Oportunidade sem previsão de fechamento",
  oportunidade_sem_proxima_acao: "Oportunidade sem próxima ação",
  oportunidade_sem_responsavel: "Oportunidade sem responsável",
  pessoa_sem_telefone: "Pessoa sem telefone",
  sla: "Prazo",
  tarefa_concluida: "Tarefa concluída",
  tarefa_vencida: "Tarefa vencida",
  team_message: "Mensagem da equipe",
  venda_data_retroativa: "Venda com data retroativa",

  // prazos (`sla_events.kind`)
  reatribuicao: "Reatribuição por prazo",
  alerta_sla: "Alerta de prazo",
  fechamento_atrasado: "Fechamento atrasado",

  // outros `kind` do código
  acquired: "Acesso obtido",
  answer: "Resposta",
  catalog: "Catálogo",
  declare: "Declaração de contingência",
  done: "Concluído",
  end_declaration: "Fim da contingência",
  externa: "Externa",
  grant_issued: "Concessão emitida",
  grant_used: "Concessão usada",
  in_progress: "Em andamento",
  interna: "Interna",
  lead: "Lead",
  login_success: "Entrada concluída",
  mudanca_etapa: "Mudança de etapa",
  note: "Nota",
  "pessoa-fisica": "Pessoa física",
  "pessoa-juridica-nacional": "Pessoa jurídica nacional",
  "pessoa-juridica-exterior": "Pessoa jurídica do exterior",
  probe: "Verificação de disponibilidade",
  reused: "Reaproveitado",
  text: "Texto",

  // gatilhos de automação
  "company.created": "Empresa cadastrada",
  "lead.created": "Lead cadastrado",
  "opportunity.created": "Oportunidade cadastrada",
  "person.created": "Pessoa cadastrada",
  registro_criado: "Registro cadastrado",
  mudanca_campo: "Campo alterado",
  chegar_data: "Chegada de uma data",

  // eventos da demanda de CMPCP
  assigned: "Demanda assumida",
  reassigned: "Demanda repassada",
  returned: "Demanda devolvida",
  cancellation_ack: "Cancelamento confirmado pelo CMPCP",
  in_analysis: "Em análise",
  poc_started: "Prova de conceito iniciada",
  poc_accepted: "Prova de conceito aceita",
  pricing_ready: "Preço pronto",
  proposal_ready: "Proposta pronta",
  proposal_sent: "Proposta enviada",
  proposal_accepted: "Proposta aceita",
  proposal_rejected: "Proposta recusada na aprovação interna",
  proposal_declined: "Proposta recusada pelo cliente",
  completed: "Demanda concluída",
  sla_breached: "Prazo estourado",
  analysis_completed: "Análise concluída",
  analysis_failed: "Análise que falhou",
  section_reanalyzed: "Seção analisada de novo",
  conformity_updated: "Conformidade atualizada",
  documents_added: "Documentos acrescentados",
  proposal_generated: "Proposta gerada",
  proposal_submitted: "Proposta enviada para aprovação",
  proposal_step_approved: "Etapa da proposta aprovada",
  poc_created: "Prova de conceito criada",
  poc_pending_approval: "Prova de conceito aguardando aprovação",
  poc_lost: "Prova de conceito não aprovada",
  requirements_reviewed: "Requisitos revisados",
  project_canceled: "Projeto cancelado",
  requirements_review_reopened: "Revisão de requisitos reaberta",
  proposal_discarded: "Proposta descartada no CMPCP",

  // comandos do CMSaaS
  force_log_collection: "Envio forçado dos registros do sistema",
  force_vulnerability_scan: "Verificação de vulnerabilidades forçada",
  force_kb_sync: "Sincronização da base de conhecimento",
  apply_update: "Atualização do sistema",
  desconhecido: "Comando que este sistema não conhece",

  // ações de IA
  create_lead: "Criar lead",
  create_meeting_action_items: "Criar tarefas da reunião",
  create_task: "Criar tarefa",
  draft_communication_reply: "Rascunhar resposta",
  mark_opportunity_at_risk: "Marcar oportunidade em risco",
  merge_duplicate_company: "Juntar empresa repetida",
  sync_meeting_to_crm: "Registrar a reunião no CRM",
  update_lead_field: "Atualizar campo do lead",

  // integrações
  google_email: "E-mail do Google",
  microsoft_email: "E-mail da Microsoft",
  custom_email: "E-mail próprio",
  google_calendar: "Agenda do Google",
  microsoft_calendar: "Agenda da Microsoft",
  econodata: "Econodata",
  presales: "CMPCP",
  read_ai: "Read.ai",
  cmpex: "CMPEX",

  // prazos de guarda (`data_retention_policies.data_type`)
  communications: "Comunicações (e-mail e WhatsApp)",
  opportunity_messages: "Conversas das oportunidades",
  team_letters: "Mensagens da equipe",
  meetings: "Reuniões, gravações e transcrições",
  documents: "Documentos anexados",
  calendar_events: "Eventos de calendário sincronizados",
  ai_runs: "Execuções de IA",
  copilot_conversations: "Conversas do copiloto",
  notifications: "Notificações",
  account_objections: "Objeções de conta",
  ai_action_undo_log: "Trilha de desfazer ação de IA",
  readai_meetings: "Reuniões do Read.ai",
  radar_entries: "Editais do Radar sem lead",
  supplier_events: "Mensagens de portais de fornecedores",
  document_reviews: "Rascunhos de revisão de documento",
};

/** Rótulo do código; `null` quando não há (quem chama decide o texto de reserva). */
export function rotuloDoCodigo(valor: unknown): string | null {
  return typeof valor === "string" ? (CODIGO_LABEL[valor] ?? null) : null;
}

const REF_DE_DEMANDA = /^cmcrm-(?:demand-cmcrm-)?(\d+)-[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/** `cmcrm-<n>-<uuid>` é a referência trocada com o CMPCP; a pessoa lê o número. */
export function nomeDaDemanda(ref: unknown): string | null {
  const numero = typeof ref === "string" ? REF_DE_DEMANDA.exec(ref)?.[1] : undefined;
  return numero ? `Demanda de CMPCP nº ${numero}` : null;
}
