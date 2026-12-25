import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, EmptyState, Select, SkeletonStack } from "./ui.js";
import { listAuditLog, type AuditLogEntryDto } from "../../api/audit.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  formatDateOnly,
  formatEventDateTimeLong,
  formatEventTimestamp,
} from "../../shared/datetime.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { formatCount, formatPercentFromPoints } from "../../shared/number.js";
import { DEAL_TYPE_LABEL, type DealType } from "../../api/pipelines.js";
import { PROPOSAL_STATUS_LABEL } from "../proposals/format.js";
import { OPPORTUNITY_STATUS_LABEL } from "../opportunities/format.js";
import { STATUS_LABEL as TASK_STATUS_LABEL } from "../tasks/format.js";
import { MEETING_STATUS_LABEL } from "../meetings/format.js";
import { USER_STATUS_LABEL } from "./format.js";

export const ACTION_LABEL: Record<string, string> = {
  insert: "Criação",
  update: "Edição",
  delete: "Exclusão",
  // AUD5 (03/12/2026): eventos explícitos, sem mudança de linha auditada por trigger.
  "auth.local.login": "Entrada com senha",
  "auth.local.login_failed": "Tentativa de entrada recusada",
  "auth.local.refresh": "Sessão renovada",
  "auth.local.refresh_reuse_detected": "Reuso de sessão detectado",
  "auth.local.logout": "Saída",
  "auth.local.password_set": "Senha definida ou trocada",
  "privacy.export": "Exportação dos dados da organização",
  "privacy.export.completed": "Exportação pronta",
  "privacy.export.cancelled": "Exportação cancelada",
  "privacy.export.failed": "Exportação que não terminou",
  "privacy.export.delivered": "Arquivo da exportação baixado",
  "platform.credential.updated": "Chave do CMSaaS alterada",
  "platform.connection.tested": "Conexão com o CMSaaS testada",
  "platform.heartbeat.forced": "Verificação com o CMSaaS forçada",
  "platform.update.apply_now": "Atualização solicitada",
  "platform.update.scheduled": "Atualização agendada",
  "platform.update.schedule_cancelled": "Agendamento de atualização cancelado",
  // CRM-F (G-04): eventos explícitos que ainda saíam com a chave crua.
  "privacy.subject_purge": "Eliminação de titular (LGPD)",
  "privacy.retention_run": "Expurgo executado à mão",
  "privacy.forget": "Esquecimento executado",
  "privacy.anonymize": "Anonimização de contato",
  "privacy.subject_export": "Arquivo do titular preparado",
  "privacy.subject_delivered": "Entrega ao titular registrada",
  "cmpex.outbox.discarded": "Desistência de envio ao CMPEX",
  // CRM-FINAL1 D7: a entrada pelo CMIaM (`auth.cmiam.<evento>`, nome montado no código, por isso a
  // varredura de rótulos não a via) saía como "Evento do sistema".
  "auth.cmiam.login": "Entrada pelo CMIaM",
  "auth.cmiam.logout_pending": "Saída pelo CMIaM pendente",
  "auth.cmiam.logout_rejected": "Saída pelo CMIaM recusada",
  "auth.cmiam.start_rate_limited": "Entrada pelo CMIaM barrada por excesso de tentativas",
  "auth.cmiam.token_timeout": "Entrada pelo CMIaM expirou",
  "auth.cmiam.proof_rejected": "Comprovante de entrada do CMIaM recusado",
  "cmiam.catalog.create": "Item do catálogo do CMIaM criado",
  "cmiam.catalog.update": "Item do catálogo do CMIaM alterado",
  "cmiam.catalog.delete": "Item do catálogo do CMIaM excluído",
  "cmiam.contingency.material": "Material de contingência do CMIaM",
  "cmiam.contingency.login": "Entrada em contingência do CMIaM",
  "cmiam.contingency.grant_requested": "Concessão de contingência solicitada",
  "cmiam.contingency.grant_issued": "Concessão de contingência emitida",
  "cmiam.contingency.grant_issued_local": "Concessão de contingência emitida localmente",
  "cmiam.link.create": "Vínculo com o CMIaM criado",
  "cmiam.link.revoke": "Vínculo com o CMIaM revogado",
  "cmiam.sessions.revoke": "Sessões revogadas pelo CMIaM",
  "cmiam.user.provision": "Usuário criado pelo CMIaM",
  "cmiam.user.update": "Usuário alterado pelo CMIaM",
  "cmiam.user.assign": "Perfil atribuído pelo CMIaM",
  "cmiam.user.admin": "Administrador definido pelo CMIaM",
  "cmiam.user.offboard": "Usuário desligado pelo CMIaM",
  "cmiam.user.erase": "Usuário apagado pelo CMIaM",
  "contingency.declared": "Contingência declarada",
  "contingency.declare_refused": "Declaração de contingência recusada",
  "contingency.declaration_ended": "Contingência encerrada",
  "contingency.state_changed": "Estado da contingência alterado",
  "contingency.reconciled": "Contingência reconciliada",
};

/** Fallback de ação sem rótulo — nunca a chave crua (CMCRM-009). */
export const ACAO_GENERICA = "Evento do sistema";

/** Ações cujo sufixo é variável (`cmiam.refused.<código>`): rótulo por prefixo. */
const ACTION_PREFIX_LABEL: [string, string][] = [
  ["cmiam.refused.", "Pedido do CMIaM recusado"],
  ["auth.cmiam.", "Entrada pelo CMIaM recusada"],
  ["auth.local.", "Evento de acesso"],
  ["platform.", "Evento da plataforma"],
  ["contingency.", "Evento de contingência"],
];

export function rotuloDaAcao(action: string): string {
  const exato = ACTION_LABEL[action];
  if (exato) return exato;
  return ACTION_PREFIX_LABEL.find(([prefixo]) => action.startsWith(prefixo))?.[1] ?? ACAO_GENERICA;
}
const PAGE_SIZE = 50;

/** Radix `Select.Item` proíbe `value=""` (reservado internamente para "limpar seleção") — sentinelas não vazias, convertidas para `undefined` só na chamada da API (ver `listAuditLog`). */
const ALL_TABLES = "todas-tabelas";
const ALL_ACTIONS = "todas-acoes";

/**
 * CMCRM-009 (QA F4, reteste R3, 10/11/2026) — quarta rodada do mesmo defeito: a cada rodada
 * rotulávamos só as tabelas que o teste tinha visto, e outras ficavam cruas (`copilot_messages`,
 * `copilot_conversations`...). Esta lista agora cobre TODA tabela que algum trigger de
 * auditoria (`audit_log_capture*`, `packages/db/migrations`) grava em `audit_log.entity_table`
 * — levantada varrendo as migrations, não só o que apareceu numa tela até hoje. O teste
 * `AdminAuditTrailPage.test.tsx` varre as mesmas migrations e falha citando a tabela se uma
 * nova ficar sem entrada aqui. Chave sem rótulo nunca aparece crua: cai em
 * `GENERIC_ENTITY_TABLE_LABEL` abaixo.
 */
const ENTITY_TABLE_OPTIONS = [
  { value: ALL_TABLES, label: "Todas as tabelas" },
  { value: "companies", label: "Empresas" },
  { value: "people", label: "Pessoas" },
  { value: "company_people", label: "Vínculos empresa-pessoa" },
  { value: "leads", label: "Leads" },
  { value: "opportunities", label: "Oportunidades" },
  { value: "tasks", label: "Tarefas" },
  { value: "activities", label: "Atividades" },
  { value: "communications", label: "Comunicações" },
  { value: "meetings", label: "Reuniões" },
  { value: "documents", label: "Documentos" },
  { value: "products", label: "Produtos" },
  { value: "proposals", label: "Propostas" },
  { value: "proposal_items", label: "Itens de proposta" },
  { value: "approvals", label: "Aprovações" },
  { value: "approval_items", label: "Itens de aprovação" },
  { value: "teams", label: "Equipes" },
  { value: "users", label: "Usuários" },
  { value: "ai_knowledge_entries", label: "Base de conhecimento" },
  { value: "ai_action_undo_log", label: "Desfazer ação de IA" },
  { value: "account_objections", label: "Objeções da conta" },
  { value: "ai_agent_settings", label: "Configuração de agente de IA" },
  { value: "ai_autonomy_promotions", label: "Promoção de autonomia de IA" },
  { value: "ai_credentials", label: "Credencial de IA" },
  { value: "ai_memory_entries", label: "Memória do assistente de IA" },
  { value: "ai_saved_analyses", label: "Análise salva" },
  { value: "approval_tiers", label: "Nível de aprovação" },
  { value: "company_enrichment_fields", label: "Enriquecimento de dados da empresa" },
  { value: "copilot_conversations", label: "Conversa com o assistente" },
  { value: "copilot_messages", label: "Mensagem do assistente" },
  { value: "data_retention_policies", label: "Política de retenção de dados" },
  { value: "data_subject_requests", label: "Solicitação do titular de dados" },
  { value: "economic_group_key_people", label: "Pessoa-chave do grupo econômico" },
  { value: "economic_groups", label: "Grupos econômicos" },
  { value: "entity_merges", label: "Fusão de duplicata" },
  { value: "integration_connections", label: "Conexão de integração" },
  { value: "integration_settings", label: "Configuração de integração" },
  { value: "integration_watches", label: "Monitoramento de integração" },
  { value: "notification_templates", label: "Modelo de notificação" },
  { value: "organization_holidays", label: "Feriado da organização" },
  { value: "permission_profiles", label: "Perfil de permissão" },
  { value: "readai_meetings", label: "Reunião do Read.ai" },
  { value: "report_definitions", label: "Definição de relatório" },
  { value: "sales_targets", label: "Meta de vendas" },
  { value: "taxonomy_terms", label: "Termo de taxonomia" },
  { value: "today_digest_preferences", label: "Preferência do resumo diário" },
  // AUD5 (migration 0138 e eventos explícitos)
  { value: "organizations", label: "Dados da organização" },
  { value: "password_policies", label: "Política de senha" },
  { value: "pipelines", label: "Funil de vendas" },
  { value: "stages", label: "Etapa do funil" },
  { value: "custom_field_definitions", label: "Campo personalizado" },
  { value: "custom_field_options", label: "Opção de campo personalizado" },
  { value: "automation_rules", label: "Regra de automação" },
  { value: "company_products", label: "Produto da empresa" },
  { value: "opportunity_products", label: "Produto da oportunidade" },
  { value: "opportunity_stakeholders", label: "Envolvido na oportunidade" },
  { value: "integration_custom_email_connections", label: "E-mail próprio (IMAP/SMTP)" },
  { value: "integration_calendar_connections", label: "Conexão de agenda" },
  { value: "platform_cmsaas_credential", label: "Chave do CMSaaS" },
  { value: "platform_commands", label: "Comando da plataforma" },
  { value: "platform_update_state", label: "Atualização da plataforma" },
  { value: "platform_update_history", label: "Histórico de atualização da plataforma" },
  { value: "privacy_subject_purge", label: "Eliminação de titular (LGPD)" },
  // CRM-AUDIT48b (migration 0154): as 55 tabelas de tenant que passaram a gravar
  { value: "account_visits", label: "Visita à conta" },
  { value: "opportunity_message_threads", label: "Conversa da oportunidade" },
  { value: "opportunity_enrichment_suggestions", label: "Sugestão de enriquecimento" },
  { value: "custom_field_values", label: "Valor de campo personalizado" },
  { value: "presales_demands", label: "Demanda de CMPCP" },
  { value: "presales_demand_cancellations", label: "Cancelamento de demanda de CMPCP" },
  { value: "presales_demand_documents", label: "Documento da demanda de CMPCP" },
  { value: "presales_demand_project_state", label: "Estado do projeto de CMPCP" },
  { value: "opportunity_cmpex_projects", label: "Projeto do CMPEX na oportunidade" },
  { value: "opportunity_addendum_ledger", label: "Aditivo da oportunidade" },
  { value: "presales_proposal_document_history", label: "Histórico do documento da proposta" },
  { value: "presales_proposal_provenance", label: "Origem da proposta (CMPCP)" },
  { value: "ai_analysis_schedules", label: "Agendamento de análise de IA" },
  { value: "user_ui_preferences", label: "Preferência de tela" },
  { value: "opportunity_messages", label: "Mensagem da oportunidade" },
  { value: "opportunity_message_attachments", label: "Anexo de mensagem da oportunidade" },
  { value: "communication_messages", label: "Mensagem de comunicação" },
  { value: "communication_message_attachments", label: "Anexo de comunicação" },
  { value: "ai_analysis_threads", label: "Conversa de análise de IA" },
  { value: "ai_analysis_turns", label: "Mensagem de análise de IA" },
  { value: "document_chunks", label: "Trecho de documento" },
  { value: "opportunity_stage_history", label: "Mudança de etapa da oportunidade" },
  { value: "opportunity_value_trail", label: "Histórico de valor da oportunidade" },
  { value: "presales_demand_events", label: "Evento da demanda de CMPCP" },
  { value: "iam_refusal_ledger", label: "Recusa de acesso (CMIaM)" },
  { value: "iam_contingency_event", label: "Evento de contingência (CMIaM)" },
  { value: "ai_runs", label: "Execução de IA" },
  { value: "automation_runs", label: "Execução de automação" },
  { value: "enrichment_runs", label: "Execução de enriquecimento" },
  { value: "sla_events", label: "Evento de prazo (SLA)" },
  { value: "notifications", label: "Aviso" },
  { value: "daily_briefings", label: "Resumo diário" },
  { value: "account_health_snapshots", label: "Saúde da conta (foto)" },
  { value: "account_intelligence_snapshots", label: "Inteligência da conta (foto)" },
  { value: "pipeline_health_snapshots", label: "Saúde do funil (foto)" },
  { value: "calendar_events", label: "Evento de agenda" },
  { value: "presales_inbound_idempotency", label: "Entrada do CMPCP (controle de repetição)" },
  { value: "erasure_value_trail_scrub", label: "Limpeza de histórico de valor (LGPD)" },
  { value: "owner_backfill_log", label: "Atribuição de responsável antigo" },
  { value: "iam_event_outbox", label: "Fila de eventos (CMIaM)" },
  { value: "iam_logout_outbox", label: "Fila de saída (CMIaM)" },
  { value: "iam_ended_sid", label: "Sessão encerrada (CMIaM)" },
  { value: "iam_machine_jti", label: "Chamada de máquina (CMIaM)" },
  { value: "iam_login_tx", label: "Entrada em andamento (CMIaM)" },
  { value: "iam_jwks_cache", label: "Chaves públicas do CMIaM" },
  { value: "iam_availability_evidence", label: "Evidência de disponibilidade (CMIaM)" },
  { value: "user_sessions", label: "Sessão de usuário" },
  { value: "password_history", label: "Histórico de senha" },
  { value: "iam_contingency_code", label: "Código de contingência" },
  { value: "iam_contingency_credential", label: "Credencial de contingência" },
  { value: "iam_temporary_access", label: "Acesso temporário" },
  { value: "iam_machine_key", label: "Chave de máquina (CMIaM)" },
  { value: "iam_applied_operation", label: "Operação aplicada (CMIaM)" },
  { value: "iam_integration", label: "Integração com o CMIaM" },
  { value: "iam_link_state", label: "Estado do vínculo com o CMIaM" },
  { value: "iam_account_link", label: "Vínculo de conta (CMIaM)" },
  { value: "iam_handover_parked", label: "Entrega pendente (CMIaM)" },
  // 0174: catálogo de vertical.
  { value: "verticals", label: "Vertical" },
  { value: "subverticals", label: "Subvertical" },
  { value: "vertical_catalog_state", label: "Envio da lista de verticais" },
];

export const ENTITY_TABLE_LABEL: Record<string, string> = Object.fromEntries(
  ENTITY_TABLE_OPTIONS.filter((opt) => opt.value !== ALL_TABLES).map((opt) => [
    opt.value,
    opt.label,
  ]),
);

/** Fallback de `entry.entityTable` sem entrada em `ENTITY_TABLE_LABEL` — nunca a chave crua. */
const GENERIC_ENTITY_TABLE_LABEL = "Registro do sistema";

const ACTION_OPTIONS = [
  { value: ALL_ACTIONS, label: "Todas as ações" },
  { value: "insert", label: "Criação" },
  { value: "update", label: "Edição" },
  { value: "delete", label: "Exclusão" },
  // CRM-F (G-04): as ações explícitas mais consultadas (o servidor aceita `action` livre).
  { value: "privacy.subject_purge", label: ACTION_LABEL["privacy.subject_purge"]! },
  { value: "privacy.export", label: ACTION_LABEL["privacy.export"]! },
  { value: "auth.local.login_failed", label: ACTION_LABEL["auth.local.login_failed"]! },
  {
    value: "auth.local.refresh_reuse_detected",
    label: ACTION_LABEL["auth.local.refresh_reuse_detected"]!,
  },
  { value: "platform.credential.updated", label: ACTION_LABEL["platform.credential.updated"]! },
  { value: "platform.update.apply_now", label: ACTION_LABEL["platform.update.apply_now"]! },
];

/**
 * CMCRM-009 (QA F4, reteste R4, quinta rodada) — a coluna "Tabela" já tinha fallback genérico
 * (`GENERIC_ENTITY_TABLE_LABEL`) desde a rodada anterior; "O que mudou" não tinha nenhum, e
 * continuou mostrando o NOME DA COLUNA cru (`updated_at`, `archived_at`,
 * `password_changed_at`, `stage_id`) porque `summarizeChanges` usava `key` direto no preview.
 * Mapa achatado (não por tabela): levantado contra as colunas reais das 45 tabelas de
 * `ENTITY_TABLE_LABEL` (`packages/db/migrations`), priorizando as de maior frequência — a
 * mesma coluna significa a mesma coisa em qualquer tabela deste schema (ex.: `created_at` é
 * sempre "Criado em"). Campo sem entrada aqui cai em `rotuloDoCampo`, nunca em "Outro campo" nem na chave
 * crua — é esse fallback, não a enumeração, que fecha o defeito de vez (diagnóstico do
 * contrato: rodada anterior rotulava só o que o teste tinha visto).
 */
export const FIELD_LABEL: Record<string, string> = {
  id: "ID",
  organization_id: "Organização",
  created_at: "Criado em",
  updated_at: "Atualizado em",
  deleted_at: "Excluído em",
  archived_at: "Arquivado em",
  password_changed_at: "Senha alterada em",
  started_at: "Iniciado em",
  finished_at: "Concluído em",
  completed_at: "Concluído em",
  received_at: "Recebido em",
  sent_at: "Enviado em",
  occurred_at: "Ocorrido em",
  expires_at: "Expira em",
  due_at: "Vence em",
  status: "Status",
  name: "Nome",
  title: "Título",
  email: "E-mail",
  phone: "Telefone",
  description: "Descrição",
  notes: "Notas",
  note: "Nota",
  label: "Rótulo",
  kind: "Tipo",
  type: "Tipo",
  category: "Categoria",
  source: "Origem",
  origin: "Origem",
  reason: "Motivo",
  outcome: "Resultado",
  error_message: "Mensagem de erro",
  created_by_user_id: "Criado por",
  updated_by_user_id: "Atualizado por",
  requested_by_user_id: "Solicitado por",
  reviewed_by_user_id: "Revisado por",
  decided_by_user_id: "Decidido por",
  approved_by_crm_user_id: "Aprovado por",
  removed_by_user_id: "Removido por",
  changed_by_user_id: "Alterado por",
  executed_by_user_id: "Executado por",
  performed_by_user_id: "Realizado por",
  confirmed_by_user_id: "Confirmado por",
  deactivated_by_user_id: "Desativado por",
  sender_user_id: "Remetente",
  sent_by_user_id: "Enviado por",
  user_id: "Usuário",
  company_id: "Empresa",
  person_id: "Pessoa",
  opportunity_id: "Oportunidade",
  lead_id: "Lead",
  proposal_id: "Proposta",
  product_id: "Produto",
  team_id: "Equipe",
  meeting_id: "Reunião",
  demand_id: "Demanda",
  approval_id: "Aprovação",
  document_id: "Documento",
  conversation_id: "Conversa",
  thread_id: "Conversa",
  connection_id: "Conexão",
  economic_group_id: "Grupo econômico",
  permission_profile_id: "Perfil de permissão",
  stage_id: "Etapa",
  from_stage_id: "Etapa de origem",
  to_stage_id: "Etapa de destino",
  pipeline_id: "Funil",
  owner_user_id: "Responsável",
  assignee_user_id: "Responsável",
  manager_user_id: "Gestor",
  role: "Papel",
  provider: "Provedor",
  model: "Modelo",
  agent_key: "Agente",
  action: "Ação",
  action_type: "Tipo de ação",
  entity_type: "Tipo de entidade",
  entity_id: "ID da entidade",
  target_type: "Tipo de alvo",
  target_id: "ID do alvo",
  subject_type: "Tipo de assunto",
  subject_id: "ID do assunto",
  cadence: "Frequência",
  currency: "Moeda",
  confidence: "Confiança",
  value: "Valor",
  amount: "Valor",
  quantity: "Quantidade",
  subject: "Assunto",
  enabled: "Habilitado",
  is_active: "Ativo",
  is_default: "Padrão",
  content: "Conteúdo",
  summary: "Resumo",
  prompt: "Instrução",
  blocks: "Conteúdo",
  tool_trace: "Rastro de ferramentas",
  tags: "Marcadores",
  slug: "Identificador",
  expected_close_date: "Previsão de fechamento",
  latest_proposal_summary: "Última proposta",
  last_interaction_summary: "Última interação",
  ai_suggestion_pending: "Sugestão de IA pendente",
  awaiting_comercial_response: "Aguardando resposta do comercial",
  ai_enabled: "IA habilitada",
  is_strategic: "Conta estratégica",
  is_system: "Do sistema",
  is_current: "Vínculo atual",
  is_manual: "Preenchido manualmente",
  is_milestone: "Marco",
  is_master_email: "E-mail principal",
  must_change_password: "Trocar senha no próximo acesso",
  has_dual_analysis: "Análise dupla",
  all_day: "Dia inteiro",
  required: "Obrigatório",
  show_in_form: "Exibir no formulário",
  show_in_detail: "Exibir no detalhe",
  show_in_list: "Exibir na lista",
  show_in_filter: "Exibir no filtro",
  auto_approve: "Aprovação automática",
  discount_approved: "Desconto aprovado",
  discount_self_decision_allowed: "Decisão própria de desconto permitida",
  discount_escalation_enabled: "Escalonamento de desconto habilitado",
  business_days_only: "Somente dias úteis",
  recurring_yearly: "Repete todo ano",
  digest_enabled: "Resumo diário habilitado",
  queue_enabled: "Fila habilitada",
  rate_limit_enabled: "Limite de requisições habilitado",
  exigir_maiuscula: "Exigir letra maiúscula",
  exigir_minuscula: "Exigir letra minúscula",
  exigir_numero: "Exigir número",
  exigir_especial: "Exigir caractere especial",
  imap_use_tls: "IMAP com TLS",
  smtp_use_tls: "SMTP com TLS",
  last_test_ok: "Último teste bem-sucedido",
  value_boolean: "Valor (Sim/Não)",
  // CRM-FINAL1 D5: colunas de negócio (empresa, oportunidade, pessoa, lead, proposta, tarefa,
  // reunião, produto) que o histórico das fichas mostrava como "Outro campo".
  legal_name: "Razão social",
  trade_name: "Nome fantasia",
  tax_id: "CNPJ",
  cnpj_root: "Raiz do CNPJ",
  domain: "Domínio",
  sector: "Setor",
  segment: "Segmento",
  relationship_status: "Relacionamento",
  potential: "Potencial",
  last_interaction_at: "Última interação em",
  next_action: "Próxima ação",
  next_action_date: "Data da próxima ação",
  partners: "Sócios",
  cnae_code: "CNAE",
  cnae_description: "Atividade (CNAE)",
  cnae_secondary: "CNAEs secundários",
  registration_status: "Situação cadastral",
  legal_nature: "Natureza jurídica",
  company_size: "Porte",
  business_size: "Porte",
  address: "Endereço",
  enrichment_source: "Fonte do enriquecimento",
  enrichment_sources: "Fontes do enriquecimento",
  enriched_at: "Enriquecido em",
  annual_revenue: "Faturamento anual",
  annual_revenue_min: "Faturamento anual (mínimo)",
  annual_revenue_max: "Faturamento anual (máximo)",
  headcount: "Número de funcionários",
  headcount_min: "Funcionários (mínimo)",
  headcount_max: "Funcionários (máximo)",
  deal_type: "Tipo de negócio",
  presales_user_id: "Pré-vendas",
  probability: "Probabilidade",
  outcome_reason: "Motivo do desfecho",
  risks: "Riscos",
  vertical: "Vertical",
  deadline: "Prazo",
  procurement_modality: "Modalidade de contratação",
  procurement_subtype: "Subtipo de contratação",
  last_contact_at: "Último contato em",
  department: "Departamento",
  emails: "E-mails",
  phones: "Telefones",
  influence: "Influência",
  decision_role: "Papel na decisão",
  relationship_strength: "Força do relacionamento",
  birth_date: "Data de nascimento",
  linkedin_url: "LinkedIn",
  contact_name: "Contato",
  channel_handle: "Contato do canal",
  message: "Mensagem",
  priority: "Prioridade",
  scheduled_at: "Agendada para",
  attendee_names: "Participantes",
  code: "Código",
  unit: "Unidade",
  reference_price: "Preço de referência",
  estimated_price: "Preço estimado",
  version: "Versão",
  total_value: "Valor total",
  valid_until: "Válida até",
  conditions: "Condições",
  responsible_user_id: "Responsável",
  unit_price: "Preço unitário",
  discount_percent: "Desconto",
  line_total: "Total da linha",
  previous_value: "Valor anterior",
  new_value: "Valor novo",
};

/**
 * Rótulo de campo do diff: o de `FIELD_LABEL` ou, sem entrada, o nome da coluna sem o sublinhado
 * ("next_step" → "Next step"). Nunca "Outro campo": o usuário precisa saber QUAL campo mudou
 * (CRM-FINAL1 D5).
 */
export function rotuloDoCampo(key: string): string {
  return FIELD_LABEL[key] ?? humanizeEnumValue(key);
}

/**
 * Colunas cujo VALOR nunca aparece no preview, mesmo com rótulo — conteúdo de IA ou segredo,
 * não dado simples de negócio. `tool_trace`/`content` de `copilot_messages` guardam nome de
 * ferramenta interna real (achado real desta rodada: `list_opportunity_activities`,
 * `query_pipeline_snapshot`); `blocks` de `ai_saved_analyses` guarda chave de gráfico
 * (achado real: `topConcentration`). Trocar o nome da ferramenta pelo rótulo dentro do texto
 * livre que a IA escreve é frágil (regex dentro de prosa gerada por modelo quebra frase e
 * nunca cobre toda ferramenta nova) — a escolha aqui é NÃO exibir o rastro técnico ao cliente,
 * só que o campo mudou. `*_hash`/`*_ciphertext`/`*_encrypted` entram pelo mesmo motivo que já
 * valia antes desta rodada: nunca são segredo em claro, mas por clareza nunca viram preview.
 */
const OPAQUE_VALUE_FIELDS = new Set([
  "content",
  "tool_trace",
  "blocks",
  "payload",
  "input_snapshot",
  "undo_payload",
  "action_payload",
  "password_hash",
  "password_encrypted",
  "api_key_ciphertext",
  "api_key_encrypted",
  "secret_ciphertext",
  "refresh_token_encrypted",
  "refresh_token_hash",
  "access_token_encrypted",
  "client_state_encrypted",
  "pair_key_encrypted",
]);

/** `users.role` — mesmo vocabulário de `userRoleLabel` (`format.ts`), repetido aqui porque o
 * diff genérico não tem acesso a um `UserDto` inteiro, só ao valor cru da coluna. */
const ROLE_VALUE_LABEL: Record<string, string> = {
  org_admin: "Administrador da Organização",
  member: "Membro",
};

/**
 * CRM-F (G-04): `privacy.subject_purge` grava só contagens (id da purga, totais por tabela) — nunca
 * dado do titular. O resumo diz quantos registros saíram, sem o JSON; sem contagem legível,
 * `null` e vale o resumo genérico.
 */
function resumoDaEliminacao(dados: Record<string, unknown> | null): string | null {
  if (!dados) return null;
  const eliminados = typeof dados.deletedTotal === "number" ? dados.deletedTotal : null;
  const anonimizados = typeof dados.anonymizedTotal === "number" ? dados.anonymizedTotal : null;
  if (eliminados === null && anonimizados === null) return "Eliminação de dados de um titular";
  return `${eliminados ?? 0} registro(s) de auditoria eliminado(s) e ${anonimizados ?? 0} anonimizado(s)`;
}

/** Lista os campos de um registro criado/excluído pelo rótulo (nunca pela chave de coluna). */
function nomesDosCampos(dados: Record<string, unknown>): string {
  const rotulos = Object.keys(dados)
    .filter((key) => key !== "search_vector")
    .map((key) => rotuloDoCampo(key));
  return [...new Set(rotulos)].join(", ");
}

/**
 * Coluna "Registro" da trilha: o NOME do registro quando o diff o traz (o ID cru não diz nada ao
 * usuário). O ID continua na dica da célula. Sem nome no diff, o texto diz isso em vez de
 * mostrar um pedaço de uuid.
 */
const CHAVES_DE_NOME = ["name", "title", "contact_name", "legal_name", "subject"] as const;
export const REGISTRO_SEM_NOME = "Registro sem nome";

function textoUtil(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() && !UUID_VALUE.test(valor) ? valor.trim() : null;
}

function resumido(texto: string, limite = 80): string {
  return texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto;
}

/**
 * CRM-FINAL2 D2: tabelas auditadas cujo nome não está em `name`/`title`. Cada uma diz como o
 * registro se chama para quem lê a trilha (o campo do diff que o identifica). `null` = o diff
 * desta linha não traz o campo; vale o rótulo da tabela (`ENTITY_TABLE_LABEL`).
 */
const NOME_POR_TABELA: Record<string, (dados: Record<string, unknown>) => string | null> = {
  documents: (d) => textoUtil(d.file_name),
  proposals: (d) => (typeof d.version === "number" ? `Proposta v${d.version}` : null),
  proposal_items: (d) => textoUtil(d.description),
  approval_items: (d) => textoUtil(d.label),
  ai_action_undo_log: (d) => textoUtil(d.action_type),
  account_objections: (d) => {
    const texto = textoUtil(d.text);
    return texto ? resumido(texto) : null;
  },
  ai_agent_settings: (d) => textoUtil(d.agent_key),
  ai_autonomy_promotions: (d) => textoUtil(d.action_type),
  approval_tiers: (d) => (typeof d.level === "number" ? `Nível ${d.level}` : null),
  company_enrichment_fields: (d) => {
    const chave = textoUtil(d.field_key);
    return chave ? rotuloDoCampo(chave) : null;
  },
  data_retention_policies: (d) => textoUtil(d.data_type),
  data_subject_requests: (d) => textoUtil(d.subject_label),
  sales_targets: (d) => textoUtil(d.label),
  taxonomy_terms: (d) => textoUtil(d.label),
  custom_field_definitions: (d) => textoUtil(d.label),
  custom_field_options: (d) => textoUtil(d.label),
  integration_settings: (d) => textoUtil(d.integration_key),
  integration_connections: (d) => textoUtil(d.provider),
  opportunity_stakeholders: (d) => textoUtil(d.role),
  platform_commands: (d) => textoUtil(d.type),
  platform_update_history: (d) => textoUtil(d.release_version),
  // CRM-AUDIT48b: o campo que identifica o registro entre os que NÃO foram omitidos da trilha
  ai_runs: (d) => textoUtil(d.agent_key),
  automation_runs: (d) => textoUtil(d.trigger_event),
  notifications: (d) => textoUtil(d.kind),
  opportunity_enrichment_suggestions: (d) => {
    const campo = textoUtil(d.field);
    return campo ? rotuloDoCampo(campo) : null;
  },
  presales_demands: (d) => textoUtil(d.demand_ref),
  presales_demand_events: (d) => textoUtil(d.event),
  presales_proposal_provenance: (d) => textoUtil(d.presales_proposal_id),
  sla_events: (d) => textoUtil(d.kind),
  user_ui_preferences: (d) => textoUtil(d.scope),
  iam_contingency_event: (d) => textoUtil(d.kind),
  iam_refusal_ledger: (d) => textoUtil(d.refusal_code),
};

function nomeNosDados(dados: Record<string, unknown>, entityTable?: string): string | null {
  for (const chave of CHAVES_DE_NOME) {
    const valor = textoUtil(dados[chave]);
    if (valor) return valor;
  }
  return entityTable ? (NOME_POR_TABELA[entityTable]?.(dados) ?? null) : null;
}

export function nomeDoRegistro(
  changes: AuditLogEntryDto["changes"],
  /** Evento de acesso (`auth.*`) no registro de usuário: o registro é quem entrou (o ator). */
  entrada?: Pick<AuditLogEntryDto, "action" | "entityTable" | "actorUserName">,
): string {
  for (const dados of [changes.new, changes.old]) {
    const nome = dados ? nomeNosDados(dados, entrada?.entityTable) : null;
    if (nome) return nome;
  }
  if (
    entrada?.entityTable === "users" &&
    entrada.action.startsWith("auth.") &&
    entrada.actorUserName
  ) {
    return entrada.actorUserName;
  }
  // Tabela conhecida sem campo-nome nesta linha (ex.: mensagem, política): o tipo do registro diz
  // o que é; "Registro sem nome" fica só para tabela que a tela nem conhece.
  return (entrada && ENTITY_TABLE_LABEL[entrada.entityTable]) || REGISTRO_SEM_NOME;
}

/**
 * Resumo legível de `{old, new}` sem despejar o JSON cru: lista os campos que mudaram entre
 * `old`/`new` (ou só as chaves presentes em criação/exclusão). Exportada (doc 12 Fase 4) para
 * reuso na aba "Histórico" da Empresa 360 — mesma formatação, sem duplicar a lógica.
 */
export function summarizeChanges(
  changes: AuditLogEntryDto["changes"],
  action?: string,
  /** Histórico das fichas: TODOS os campos e o valor inteiro, sem "…" (CRM-FINAL1 D5). */
  completo = false,
): {
  summary: string;
  title: string;
} {
  const { old: before, new: after } = changes;
  const eliminacao = action === "privacy.subject_purge" ? resumoDaEliminacao(after) : null;
  if (eliminacao) return { summary: eliminacao, title: eliminacao };
  if (before && after) {
    const keys = Object.keys(after).filter(
      (key) =>
        key !== "search_vector" && JSON.stringify(after[key]) !== JSON.stringify(before[key]),
    );
    if (keys.length === 0)
      return {
        summary: "Sem alteração de campo visível",
        title: "Sem alteração de campo visível",
      };
    const moedaAntes = moedaDaLinha(before, after);
    const moedaDepois = moedaDaLinha(after, before);
    const limite = completo ? Number.POSITIVE_INFINITY : LIMITE_DO_VALOR;
    const frase = (key: string) =>
      `${rotuloDoCampo(key)}: ${formatFieldValue(key, before[key], moedaAntes, limite)} → ${formatFieldValue(key, after[key], moedaDepois, limite)}`;
    const preview = keys
      .slice(0, completo ? keys.length : 3)
      .map(frase)
      .join("; ");
    return {
      summary: `${keys.length} campo(s) alterado(s) — ${preview}${!completo && keys.length > 3 ? "…" : ""}`,
      // A dica diz TODAS as alterações em frase (nunca o JSON do diff).
      title: keys.map(frase).join("\n"),
    };
  }
  if (after)
    return {
      summary: `Registro criado (${Object.keys(after).length} campos)`,
      title: `Registro criado. Campos preenchidos: ${nomesDosCampos(after)}`,
    };
  if (before)
    return {
      summary: `Registro excluído (${Object.keys(before).length} campos)`,
      title: `Registro excluído. Campos que existiam: ${nomesDosCampos(before)}`,
    };
  return { summary: "—", title: "" };
}

/**
 * `status` de qualquer tabela do diff, com o MESMO rótulo que a tela da entidade usa
 * (propostas, oportunidades, tarefas, reuniões — mapas reaproveitados, não texto novo). O diff
 * genérico não sabe a tabela de origem; os valores que se repetem entre telas (`aberta`,
 * `processando`, `falha`) têm o mesmo rótulo nelas, então a ordem do spread não muda o texto.
 */
const STATUS_VALUE_LABEL: Record<string, string> = {
  ...USER_STATUS_LABEL,
  ...MEETING_STATUS_LABEL,
  ...TASK_STATUS_LABEL,
  ...OPPORTUNITY_STATUS_LABEL,
  ...PROPOSAL_STATUS_LABEL,
};

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SNAKE_CASE_VALUE = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)+$/;
const UUID_VALUE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUID cru é identificador técnico (CMCRM-F4-R6-001): o diff não traz o nome do registro. */
const REGISTRO_VINCULADO = "registro vinculado";

/** Valor desconhecido em snake_case → texto humanizado ("em_analise" → "Em analise"), nunca cru. */
function humanizeEnumValue(value: string): string {
  const spaced = value.replace(/[_-]+/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Rótulo de perfil (qualquer chave) ou de `status` (só na chave `status`); `null` se não houver. */
function formatLabelledValue(key: string, value: string): string | null {
  if (value in ROLE_VALUE_LABEL) return ROLE_VALUE_LABEL[value] ?? value;
  if (key === "status" && value in STATUS_VALUE_LABEL) return STATUS_VALUE_LABEL[value] ?? value;
  if (key === "deal_type" && value in DEAL_TYPE_LABEL) return DEAL_TYPE_LABEL[value as DealType];
  return null;
}

/** ISO com hora ou só data → formato da tela; `null` se não for data válida. */
function formatDateValue(value: string): string | null {
  if (ISO_DATETIME.test(value) && !Number.isNaN(Date.parse(value)))
    return formatEventDateTimeLong(value);
  if (ISO_DATE_ONLY.test(value) && !Number.isNaN(Date.parse(value))) return formatDateOnly(value);
  return null;
}

/** Limite do valor na linha da trilha geral; as fichas (Histórico) mostram o valor inteiro. */
const LIMITE_DO_VALOR = 40;

function formatStringValue(key: string, value: string, limite: number): string {
  const known = formatLabelledValue(key, value) ?? formatDateValue(value);
  if (known !== null) return known;
  if (UUID_VALUE.test(value)) return REGISTRO_VINCULADO;
  if (SNAKE_CASE_VALUE.test(value)) return humanizeEnumValue(value).slice(0, limite);
  return value.slice(0, limite);
}

/**
 * Lista ou objeto do diff (sócios, endereço, marcadores) em texto legível: textos e números
 * separados por vírgula; objeto, só os valores simples. Sem nada legível, `null` (vale "(alterado)").
 */
function formatCompositeValue(value: object, limite: number): string | null {
  const itens: unknown[] = Array.isArray(value) ? value : Object.values(value);
  const partes = itens
    .map((item) => {
      // Lista de objetos (sócios, CNAEs): o nome do item; sem nome, nada a dizer dele.
      if (item !== null && typeof item === "object") {
        const dono = item as Record<string, unknown>;
        const nome = dono.name ?? dono.nome ?? dono.description ?? dono.descricao;
        return typeof nome === "string" ? nome : "";
      }
      return typeof item === "string" || typeof item === "number" ? String(item) : "";
    })
    .map((texto) => texto.trim())
    .filter(Boolean);
  if (partes.length === 0) return itens.length === 0 ? "—" : null;
  return partes.join(", ").slice(0, limite);
}

/**
 * K-CRM-D2: colunas monetárias e percentuais do diff (`packages/db/src/types.ts`). O valor gravado
 * na auditoria é o cru do banco (`18000.5`); a tela o mostra com o MESMO formatador da trilha de
 * valor da oportunidade (`formatCurrencyExactBRL`) e os de `shared/number.ts`, nunca com ponto decimal.
 */
const MONEY_FIELDS = new Set([
  "value",
  "amount",
  "estimated_price",
  "reference_price",
  "total_value",
  "unit_price",
  "line_total",
  "target_value",
  "previous_value",
  "new_value",
]);
const PERCENT_FIELDS = new Set([
  "probability",
  "suggested_probability",
  "discount_percent",
  "min_percent",
  "max_percent",
  "approval_max_discount_percent",
  "sow_percent",
]);
const NUMERIC_TEXT = /^-?\d+(?:\.\d+)?$/;

/** Número do diff (número JSON ou texto numérico do `numeric` do banco); `null` se não for. */
function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && NUMERIC_TEXT.test(value)) return Number(value);
  return null;
}

function formatMoney(value: number, moeda: string): string {
  if (moeda === "BRL") return formatCurrencyExactBRL(value);
  try {
    return value.toLocaleString("pt-BR", { style: "currency", currency: moeda });
  } catch {
    return formatCurrencyExactBRL(value);
  }
}

/** Moeda da MESMA linha do diff (`currency`); sem ela, a moeda do sistema (BRL). */
function moedaDaLinha(...linhas: (Record<string, unknown> | null)[]): string {
  for (const linha of linhas) {
    const moeda = linha?.currency;
    if (typeof moeda === "string" && /^[A-Za-z]{3}$/.test(moeda)) return moeda.toUpperCase();
  }
  return "BRL";
}

/** Dinheiro, percentual ou número do diff em pt-BR; `null` se o valor não for numérico. */
function formatNumericValue(key: string, value: unknown, moeda: string): string | null {
  const numero = asNumber(value);
  if (numero === null) return null;
  if (MONEY_FIELDS.has(key)) return formatMoney(numero, moeda);
  if (PERCENT_FIELDS.has(key))
    return formatPercentFromPoints(numero, Number.isInteger(numero) ? 0 : 2);
  if (typeof value !== "number") return null;
  return Number.isInteger(numero) ? formatCount(numero) : numero.toLocaleString("pt-BR");
}

export function formatFieldValue(
  key: string,
  value: unknown,
  moeda = "BRL",
  limite = LIMITE_DO_VALOR,
): string {
  if (OPAQUE_VALUE_FIELDS.has(key)) return "(alterado)";
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  const numerico = formatNumericValue(key, value, moeda);
  if (numerico !== null) return numerico;
  if (typeof value === "string") return formatStringValue(key, value, limite);
  if (typeof value === "object") return formatCompositeValue(value, limite) ?? "(alterado)";
  return String(value).slice(0, limite);
}

/**
 * `/app/admin/audit-trail` (doc 10 §3 Fase 11) — trilha de auditoria GERAL do sistema
 * (empresas, oportunidades, propostas, aprovações etc.), gravada por trigger de banco
 * (`audit_log_capture()`, migration 0013), nunca por código de aplicação. Distinta de
 * `AdminAuditPage.tsx` (`/app/admin/audit`, Fase 10), que é a trilha de execuções/sugestões
 * de agente de IA — escopo diferente e intencional, não tocado aqui.
 */
export function AdminAuditTrailPage() {
  const [page, setPage] = useState(1);
  const [entityTable, setEntityTable] = useState(ALL_TABLES);
  const [action, setAction] = useState(ALL_ACTIONS);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` (sem guarda de `cancelled` —
   * respostas fora de ordem podiam se sobrescrever, achado real corrigido de graça pela
   * migração: `useAsyncData` já ignora respostas de gerações antigas) para `useAsyncData`.
   */
  const auditQuery = useAsyncData<{ items: AuditLogEntryDto[]; total: number }>(async () => {
    try {
      const result = await listAuditLog({
        entityTable: entityTable === ALL_TABLES ? undefined : entityTable,
        action: action === ALL_ACTIONS ? undefined : action,
        page,
        pageSize: PAGE_SIZE,
      });
      return { items: result.items, total: result.total };
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "a trilha de auditoria"), { cause: err });
    }
  }, [entityTable, action, page]);
  const entries = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const loading = auditQuery.loading;
  const error = auditQuery.error?.message ?? null;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout
      active="auditoria-geral"
      title="Trilha de auditoria"
      publishTitle
      description="Registro imutável de criação/edição/exclusão de dados da organização — gravado automaticamente pelo sistema, nunca editável."
      actions={
        <div className="flex gap-2">
          <Select
            aria-label="Filtrar por tabela"
            value={entityTable}
            onValueChange={(value) => {
              setPage(1);
              setEntityTable(value);
            }}
            options={ENTITY_TABLE_OPTIONS}
            className="w-44"
          />
          <Select
            aria-label="Filtrar por ação"
            value={action}
            onValueChange={(value) => {
              setPage(1);
              setAction(value);
            }}
            options={ACTION_OPTIONS}
            className="w-44"
          />
        </div>
      }
    >
      {loading ? (
        <SkeletonStack />
      ) : error ? (
        <InlineError message={error} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="Nenhum registro de auditoria ainda"
          description="A trilha aparece aqui conforme empresas, oportunidades, propostas e demais dados reais são criados/editados/excluídos."
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full font-sans text-xs">
              <thead>
                <tr className="border-b border-border text-left text-text-muted">
                  <th className="px-3 py-2 type-th text-text-muted">Quando</th>
                  <th className="px-3 py-2 type-th text-text-muted">Quem</th>
                  <th className="px-3 py-2 type-th text-text-muted">Ação</th>
                  <th className="px-3 py-2 type-th text-text-muted">Tabela</th>
                  <th className="px-3 py-2 type-th text-text-muted">Registro</th>
                  <th className="px-3 py-2 type-th text-text-muted">O que mudou</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const { summary, title } = summarizeChanges(entry.changes, entry.action);
                  return (
                    <tr key={entry.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-mono text-text-muted">
                        {formatEventTimestamp(entry.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-text">{entry.actorUserName ?? "Sistema"}</td>
                      <td className="px-3 py-2 text-text-soft">{rotuloDaAcao(entry.action)}</td>
                      <td className="px-3 py-2 text-text-soft" title={entry.entityTable}>
                        {ENTITY_TABLE_LABEL[entry.entityTable] ?? GENERIC_ENTITY_TABLE_LABEL}
                      </td>
                      <td className="px-3 py-2 text-text-soft" title={entry.entityId}>
                        {nomeDoRegistro(entry.changes, entry)}
                      </td>
                      <td className="max-w-md truncate px-3 py-2 text-text-soft" title={title}>
                        {summary}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between">
            <span className="type-aux text-text-muted">
              Página {page} de {totalPages} — {total} registro(s)
            </span>
            <div className="flex gap-1.5">
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                Anterior
              </Button>
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                Próxima
              </Button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
