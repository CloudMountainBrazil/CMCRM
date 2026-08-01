/**
 * Modelagem das entidades do CMCRM para o protótipo (Gate D, Fase 3).
 *
 * Escopo: campos suficientes para o dataset de demonstração do doc
 * `CMCRM_05_ESPECIFICACAO_PROTOTIPO_NAVEGAVEL_v1.0.md` §6 e para as telas das
 * fases 4-13. Não é o modelo de dados de produção (doc
 * `CMCRM_01_CONCEITO_MODELO_FUNCIONAL_E_PERMISSOES_v1.0.md` §7 é mais amplo,
 * ex. Proposta e Item da Oportunidade completos, catálogo de permissões) —
 * subconjunto pragmático, decisão local de protótipo (doc 08, decisões
 * estruturais item 1: o protótipo é descartável).
 */

export type ID = string;

// ---------------------------------------------------------------------------
// Organização, equipes, usuários (doc 01 §7.1/7.3, doc 05 §6.1)
// ---------------------------------------------------------------------------

export type OrganizationStatus = "ativa" | "em-configuracao" | "suspensa";

export interface Organization {
  id: ID;
  legalName: string;
  displayName: string;
  /** CNPJ — exibido somente leitura em Administração › Organização (Fase 11, doc 07 §2.17). */
  taxId?: string;
  country: string;
  language: string;
  timezone: string;
  currency: string;
  deploymentModel: "cloud" | "on-premise";
  status: OrganizationStatus;
  activatedAt?: string;
}

/**
 * Assinatura/contrato — dado vindo do CMSaaS, somente leitura no CMCRM
 * (Fase 11, doc 07 §2.17: "mesmo padrão do PreSales"). Pendência
 * cross-project já registrada (doc 07 §2.17): o CMSaaS ainda não expõe isso
 * de verdade para o CMCRM — este é o formato simulado do protótipo.
 */
export interface Subscription {
  plan: string;
  renewalDate: string;
  seatsLimit: number;
  seatsUsed: number;
}

export interface Team {
  id: ID;
  name: string;
  description?: string;
  managerUserId?: ID;
  region?: string;
}

export type UserJobRole = "Executivo" | "Gestora" | "Pré-vendas" | "Administradora";
export type UserStatus = "ativo" | "convite-pendente";

export interface User {
  id: ID;
  name: string;
  jobRole: UserJobRole;
  teamId?: ID;
  email: string;
  avatarInitials: string;
  /** Ausente = "ativo" (default) — só Fase 11 popula "convite-pendente" (Bruno Lima, doc 07 §2.16). */
  status?: UserStatus;
}

/**
 * Perfil de acesso (permission set) — Fase 11, doc 07 §2.17 ("editor de
 * perfis de acesso: Usuários e equipes ganha uma tela de gestão de
 * permission sets, não só lista de usuários"). As 4 linhas de permissão de
 * cada perfil seguem o vocabulário real de `CMCRM_01 §13.3-13.6` (Gestor
 * Comercial, Executivo Comercial, Pré-vendas, Visualizador); o perfil
 * "Executivo Comercial" reproduz literalmente o exemplo do wireframe
 * (`design/administracao-setup-v1.html`, seção `usuarios`/aba `perfis`).
 * Cada perfil se associa a `User.jobRole` (sem campo de associação novo) —
 * a contagem de usuários por perfil é derivada ao vivo do dataset real, não
 * armazenada aqui.
 */
export interface AccessProfilePermissionRow {
  category: string;
  level: string;
  /** true = nível restritivo (ex. "Sem acesso"), estilizado em destaque no perfil. */
  restricted?: boolean;
}

export interface AccessProfile {
  id: ID;
  name: string;
  /** `User.jobRole` correspondente, quando o perfil tem usuários reais associados no dataset. */
  jobRole?: UserJobRole;
  permissions: AccessProfilePermissionRow[];
}

// ---------------------------------------------------------------------------
// Grupo econômico, empresa, pessoa (doc 01 §7.4-7.6, doc 05 §6.2-6.4/6.6)
// ---------------------------------------------------------------------------

export type PotentialLevel = "alto" | "medio" | "baixo";

export interface EconomicGroup {
  id: ID;
  name: string;
  sector: string;
  potential: PotentialLevel;
  classification: string;
  ownerUserId: ID;
  summary?: string;
  risks?: string[];
  companyIds: ID[];
}

export type CompanyType =
  | "prospect"
  | "cliente"
  | "parceiro"
  | "distribuidor"
  | "integrador"
  | "fornecedor"
  | "concorrente"
  | "orgao-publico"
  | "inativa";

export interface ShareOfWallet {
  currentPct: number;
  potentialPct: number;
}

export interface PurchasingPower {
  classification: PotentialLevel;
  estimatedAnnualBudget?: string;
}

export interface Company {
  id: ID;
  name: string;
  legalName?: string;
  taxId?: string;
  domain?: string;
  sector: string;
  segment?: string;
  type: CompanyType;
  economicGroupId?: ID;
  ownerUserId: ID;
  teamId: ID;
  relationshipStatus: string;
  potential?: PotentialLevel;
  lastInteractionAt?: string;
  lastInteractionSummary?: string;
  nextAction?: string;
  executiveSummary?: string;
  origin?: string;
  tags?: string[];
  shareOfWallet?: ShareOfWallet;
  purchasingPower?: PurchasingPower;
}

export interface PersonCompanyLink {
  companyId: ID;
  title: string;
  department?: string;
  isCurrent: boolean;
  linkType: "funcionario" | "consultor" | "terceiro";
}

export type DecisionRole =
  | "decisor-economico"
  | "decisor-tecnico"
  | "comprador"
  | "usuario"
  | "influenciador"
  | "patrocinador"
  | "detrator"
  | "juridico"
  | "financeiro"
  | "consultor"
  | "desconhecido";

export interface Person {
  id: ID;
  name: string;
  title: string;
  department?: string;
  emails: string[];
  phones?: string[];
  influence: "alta" | "media" | "baixa";
  decisionRole: DecisionRole;
  relationshipStrength?: "forte" | "media" | "fraca";
  ownerUserId: ID;
  lastInteractionAt?: string;
  status: "ativo" | "inativo";
  companyLinks: PersonCompanyLink[];
}

// ---------------------------------------------------------------------------
// Pipeline, etapa, oportunidade, stakeholder (doc 01 §7.8-7.11, doc 07 §2.11)
// ---------------------------------------------------------------------------

export type StageType = "aberta" | "ganha" | "perdida";

export interface Stage {
  id: ID;
  name: string;
  order: number;
  type: StageType;
  tone?: "success" | "danger";
  description: string;
  entryCriteria: string;
  exitTrigger: string;
  suggestedProbability: number;
}

export interface Pipeline {
  id: ID;
  name: string;
  description?: string;
  isDefault: boolean;
  status: "ativo" | "arquivado";
  currency: string;
  stages: Stage[];
}

export interface Stakeholder {
  personId: ID;
  role: DecisionRole;
  influence: "alta" | "media" | "baixa";
  interest: "alto" | "medio" | "baixo";
  stance: "favoravel" | "neutro" | "contrario" | "desconhecido";
  /**
   * Reporta a outro stakeholder da mesma empresa (referência a `personId`),
   * opcional — Fase 8, doc 07 §2.9 item 3 (hierarquia com mapa de
   * influência da Empresa 360). Escopo por oportunidade como o restante de
   * `Stakeholder`; a visão de hierarquia da Empresa 360 agrega os
   * stakeholders de todas as oportunidades da empresa (doc 08, decisão 38).
   */
  reportsTo?: ID;
}

export type OpportunityStatus = "aberta" | "ganha" | "perdida";

export interface OpportunityConflict {
  conflictingUserId: ID;
  field: "stageId" | "value" | "expectedCloseDate";
  localValue: string;
  remoteValue: string;
  detectedAt: string;
}

export interface Opportunity {
  id: ID;
  name: string;
  companyId: ID;
  pipelineId: ID;
  stageId: ID;
  ownerUserId: ID;
  teamId: ID;
  origin: string;
  status: OpportunityStatus;
  value: number;
  currency: string;
  expectedCloseDate?: string;
  probability?: number;
  stakeholders: Stakeholder[];
  risks?: string[];
  nextAction?: string;
  nextActionDate?: string;
  outcomeReason?: string;
  latestProposalSummary?: string;
  conflict?: OpportunityConflict;
}

// ---------------------------------------------------------------------------
// Lead (doc 01 §7.7)
// ---------------------------------------------------------------------------

export type LeadOrigin =
  | "whatsapp"
  | "formulario"
  | "email"
  | "evento"
  | "indicacao"
  | "importacao"
  | "api"
  | "integracao"
  | "manual";

export type LeadStatus = "novo" | "em-qualificacao" | "qualificado" | "descartado" | "convertido";

export interface LeadCandidateMatch {
  companyId: ID;
  confidence: number;
}

export interface Lead {
  id: ID;
  contactName?: string;
  origin: LeadOrigin;
  status: LeadStatus;
  channelHandle: string;
  message: string;
  createdAt: string;
  ownerUserId?: ID;
  convertedCompanyId?: ID;
  convertedOpportunityId?: ID;
  ambiguousMatches?: LeadCandidateMatch[];
}

// ---------------------------------------------------------------------------
// Comunicações, reuniões, agentes (doc 05 §6.7-6.9)
// ---------------------------------------------------------------------------

export type CommunicationChannel = "email" | "whatsapp";
export type CommunicationDirection = "inbound" | "outbound";
export type CommunicationStatus = "novo" | "aguardando-resposta" | "respondido" | "arquivado";

export interface CommunicationHandoff {
  fromQueue: string;
  reason: string;
}

export interface Communication {
  id: ID;
  channel: CommunicationChannel;
  direction: CommunicationDirection;
  threadId: string;
  fromLabel: string;
  subject?: string;
  preview: string;
  status: CommunicationStatus;
  relatedCompanyId?: ID;
  relatedPersonId?: ID;
  relatedLeadId?: ID;
  relatedOpportunityId?: ID;
  receivedAt: string;
  waitingSinceDays?: number;
  /** Transferida de um agente de IA para atendimento humano (Fase 7, doc 05 §8.4/§13 estado "handoff"). */
  handoff?: CommunicationHandoff;
}

// ---------------------------------------------------------------------------
// Mensagens de thread (Fase 7) — entidade só de protótipo, mesmo padrão
// pragmático de Recomendação (doc 08, decisão 21): `Communication` (doc 05
// §6.7) modela uma linha de fila/inbox, não o histórico completo de um
// thread. `ThreadMessage` cobre os elementos de doc 05 §8.4 (bolhas,
// resumo/sugestão de IA, nota interna, handoff, anexos) que uma única
// `Communication` por thread não sustenta.
// ---------------------------------------------------------------------------

export type ThreadMessageKind = "message" | "ai-note" | "internal-note" | "handoff";
export type ThreadMessageDeliveryStatus = "sent" | "failed" | "draft";

export interface ThreadMessageAttachment {
  id: ID;
  name: string;
  sizeLabel: string;
}

export interface ThreadMessage {
  id: ID;
  threadId: string;
  kind: ThreadMessageKind;
  /** Só se aplica a `kind: "message"`. */
  direction?: CommunicationDirection;
  authorLabel: string;
  body: string;
  sentAt: string;
  deliveryStatus?: ThreadMessageDeliveryStatus;
  attachments?: ThreadMessageAttachment[];
  /** Só se aplica a `kind: "ai-note"` — rótulo curto ("Resumo da IA", "Sugestão"). */
  aiLabel?: string;
  evidence?: string;
}

export type MeetingKind = "externa" | "interna";
export type MeetingStatus = "agendada" | "em-processamento" | "processada";

/** Participante do briefing pré-reunião (Fase 10, Antes da reunião — doc 05 §9.6/§13). */
export interface MeetingParticipant {
  name: string;
  role?: string;
  relationship?: string;
}

/**
 * Ação proposta pela IA no pacote pós-reunião (Fase 10, Depois da reunião).
 * `kind: "etapa"` exige aprovação do gestor (fila de Aprovações) em vez de
 * aplicar direto — mesma fronteira de autorização de `Session.permissions.
 * canApprove` (cenários 7/8/9).
 */
export interface MeetingProposedAction {
  id: ID;
  label: string;
  kind: "tarefa" | "campo" | "risco" | "etapa";
  assignee?: string;
  due?: string;
  diffBefore?: string;
  diffAfter?: string;
  evidence?: string;
  requiresApproval?: boolean;
  defaultChecked?: boolean;
}

export interface Meeting {
  id: ID;
  title: string;
  kind: MeetingKind;
  companyId?: ID;
  opportunityId?: ID;
  scheduledAt: string;
  status: MeetingStatus;
  attendeeNames: string[];
  /** Briefing pré-reunião (IA) já está pronto para consulta — Meu Dia (Fase 6) e Antes/Depois da reunião (Fase 10). */
  briefingReady?: boolean;
  /** Objetivo editável da reunião (Antes da reunião, doc 05 §9.6 "editar objetivo"). */
  objective?: string;
  /** Texto curto do briefing gerado por IA ("◆ Briefing"). */
  briefingSummary?: string;
  briefingParticipants?: MeetingParticipant[];
  pendingItems?: string[];
  suggestedQuestions?: string[];
  summary?: string;
  actionItems?: string[];
  /** Pacote de ações propostas pelo processamento pós-reunião (Depois da reunião, estado "pacote pronto"). */
  proposedActions?: MeetingProposedAction[];
  /** Rascunho de follow-up (editável antes de aplicar; consultável depois de enviado — doc 05 §9.6 "abrir rascunho"). */
  followUpDraft?: string;
  /** Notas manuais preservadas quando a transcrição falha (estado "erro"). */
  manualNotes?: string;
}

export type AgentKind = "autonomo" | "assistivo";
export type AgentStatus = "publicado" | "rascunho" | "teste";

export interface Agent {
  id: ID;
  name: string;
  version: string;
  kind: AgentKind;
  status: AgentStatus;
  description?: string;
}

// ---------------------------------------------------------------------------
// Integrações, orçamento de IA, aprovações — suporte aos cenários 4/5/6/13
// ---------------------------------------------------------------------------

export type IntegrationStatus = "conectada" | "desconectada" | "erro";

export interface Integration {
  id: ID;
  name: string;
  provider: string;
  status: IntegrationStatus;
  lastSyncAt?: string;
  /** Linha descritiva do cartão (conta conectada, escopo, disponibilidade) — Fase 11. */
  meta?: string;
  /**
   * Presente + `status: "conectada"` → estado "atenção" (doc 05 §13), sem
   * precisar de um 4º valor em `IntegrationStatus`. Fase 11, real desde o
   * fixture (PreSales Compliance Platform, token expirando).
   */
  warningExpiresInDays?: number;
}

export type WhatsappNumberKind = "equipe" | "pessoal";

/**
 * Números do modelo híbrido de WhatsApp (doc 01 §12.1, doc 07 §2.17) — só a
 * tabela de exemplo do wireframe (Fase 11); gestão completa (+Número
 * pessoal/Configurar número de equipe) fora do escopo das 4 interações do
 * doc 05 §9.7 desta fase.
 */
export interface WhatsappNumber {
  id: ID;
  phoneMasked: string;
  kind: WhatsappNumberKind;
  ownerUserId?: ID;
  teamLabel?: string;
  status: IntegrationStatus;
}

export interface AIAvailability {
  available: boolean;
  reason?: string;
}

export interface AIBudget {
  currency: string;
  period: "mensal";
  limit: number;
  used: number;
  projected: number;
  limitReached: boolean;
  /**
   * Dias decorridos/total do período (Fase 12, doc 07 §2.17 — "Gasto até
   * agora (18 de 31 dias)"). Campos específicos em vez de calcular a partir
   * da data real do sistema, mesmo raciocínio do item 57 (campo dedicado em
   * vez de mecanismo novo): datas de cenário e data do sistema não
   * precisam coincidir.
   */
  daysElapsed: number;
  daysInMonth: number;
}

/** Custo mensal por agente (Fase 12, IA → Visão geral, doc 07 §2.17). */
export interface AgentMonthlyCost {
  agentId: ID;
  executions: number;
  costBRL: number;
}

/** Ferramenta habilitável de um agente, com o rótulo de risco do wireframe (Fase 12, doc 05 §9.7 "alterar tool"). */
export interface AgentTool {
  name: string;
  riskLabel: string;
  enabled: boolean;
}

/** Item de base de conhecimento vinculado a um agente (Fase 12, aba "Conhecimento"). */
export interface AgentKnowledgeItem {
  name: string;
  active: boolean;
}

/** Regra de autonomia de um agente (Fase 12, doc 05 §9.7 "alterar autonomia"). */
export type AgentAutonomyMode = "aprovacao-previa" | "automatica-reversivel";

export interface AgentAutonomyRule {
  name: string;
  mode: AgentAutonomyMode;
}

export type AgentVersionStatus = "rascunho" | "publicada" | "arquivada";

/** Versão imutável publicada de um agente (Fase 12, doc 05 §9.7 "publicar"/"ver versão"). */
export interface AgentVersion {
  version: string;
  status: AgentVersionStatus;
  publishedBy?: string;
  publishedAt?: string;
}

/** Passo de execução simulada de um dry-run (Fase 12, doc 05 §9.7 "executar dry-run"). */
export interface AgentTraceStep {
  label: string;
  durationLabel: string;
}

export interface AgentDryRunResult {
  steps: AgentTraceStep[];
  draftPreview: string;
  tokens: number;
  costBRL: number;
}

/**
 * Configuração completa de um agente para o editor (Fase 12, wireframe
 * `administracao-setup-v1.html` seção `agente-editor`). Escopo pragmático
 * (doc 08 item 1): modelado só para o agente real pinado no editor
 * (Comunicação v7, mesmo padrão de rota nomeada da Fase 10/11), não para um
 * catálogo completo de todos os agentes — os outros 6 aparecem só na lista
 * (`AdminAIAgentsPage`), sem editor próprio nesta fase.
 */
export interface AgentDetail {
  agentId: ID;
  role: string;
  instructions: string;
  model: string;
  credential: string;
  tools: AgentTool[];
  budgetPerRunBRL: number;
  maxSteps: number;
  knowledge: AgentKnowledgeItem[];
  autonomy: AgentAutonomyRule[];
  versions: AgentVersion[];
}

export type ApprovalItemStatus = "pendente" | "aprovado" | "rejeitado";

export interface ApprovalItem {
  id: ID;
  label: string;
  status: ApprovalItemStatus;
}

export type ApprovalStatus = "pendente" | "aprovada" | "rejeitada" | "parcial";

/** Fila de Aprovações (Fase 10, doc 05 §9.6/§13) — categorias das abas da fila. */
export type ApprovalCategory = "comerciais" | "dados" | "comunicacao" | "ia";

export interface ApprovalDiffRow {
  field: string;
  before?: string;
  after: string;
}

export interface Approval {
  id: ID;
  subject: string;
  /** Origem humana (solicitação de um usuário) — mutuamente exclusivo com `requestedByAgentName` na prática dos dados, mas não no tipo. */
  requestedByUserId?: ID;
  /** Origem por agente de IA (ex. "Reuniões", "Comunicação", "Qualidade do CRM"). */
  requestedByAgentName?: string;
  createdAt: string;
  category: ApprovalCategory;
  relatedOpportunityId?: ID;
  relatedCompanyId?: ID;
  relatedMeetingId?: ID;
  evidence?: string;
  diff?: ApprovalDiffRow[];
  /** Rótulo do botão primário quando difere de "Aprovar" (ex. "Aprovar e enviar"). */
  primaryActionLabel?: string;
  status: ApprovalStatus;
  items: ApprovalItem[];
}

// ---------------------------------------------------------------------------
// Tarefa (doc 01 §8.2) e Recomendação de IA (doc 05 §8.5, §9.2) — Meu Dia
// (Fase 6). Recomendação não tem entidade própria no doc 01: modelada aqui
// como decisão local de protótipo (mesmo padrão do item 14 do doc 08),
// usando o vocabulário de doc 05 §8.5 (recomendação, evidência, confiança).
// ---------------------------------------------------------------------------

export type TaskStatus = "aberta" | "em-andamento" | "aguardando" | "concluida" | "cancelada";
export type TaskPriority = "alta" | "media" | "baixa";
export type TaskOrigin = "manual" | "ia" | "reuniao";

export interface Task {
  id: ID;
  title: string;
  description?: string;
  assigneeUserId: ID;
  priority: TaskPriority;
  /** Data-limite (ISO). Tarefas com `dueAt` no passado e `status` não concluído/cancelado contam como atrasadas. */
  dueAt: string;
  status: TaskStatus;
  relatedCompanyId?: ID;
  relatedOpportunityId?: ID;
  relatedMeetingId?: ID;
  origin: TaskOrigin;
  createdByUserId: ID;
}

// ---------------------------------------------------------------------------
// Produto/Serviço (doc 01 §7.12) e Proposta (doc 01 §7.14) — Fase 13. Escopo
// pragmático (doc 08 item 1): campos suficientes para a lista de Produtos e
// a lista/visualização de Propostas, não um catálogo completo nem um CPQ
// (o doc 01 já descarta CPQ completo explicitamente).
// ---------------------------------------------------------------------------

export type ProductStatus = "ativo" | "descontinuado";

export interface Product {
  id: ID;
  code: string;
  name: string;
  description?: string;
  category: string;
  manufacturer?: string;
  unit: string;
  referencePrice: number;
  currency: string;
  status: ProductStatus;
  tags?: string[];
}

export type ProposalStatus = "rascunho" | "em-aprovacao" | "aprovada" | "enviada" | "revisada" | "aceita" | "rejeitada" | "expirada";

export interface ProposalItem {
  productId?: ID;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct?: number;
  value: number;
}

export interface Proposal {
  id: ID;
  opportunityId: ID;
  version: number;
  status: ProposalStatus;
  value: number;
  currency: string;
  validUntil?: string;
  items: ProposalItem[];
  conditions?: string;
  documentName?: string;
  responsibleUserId: ID;
  approverUserIds?: ID[];
  sentAt?: string;
  respondedAt?: string;
  history: { at: string; label: string }[];
}

export type RecommendationPriority = "alta" | "media" | "baixa";
export type RecommendationActionKind = "responder" | "criar-tarefa" | "revisar";
export type RecommendationStatus = "pendente" | "adiada" | "ignorada" | "executada";
/** Como a recomendação some da fila ao ser descartada (varia por item, refletindo o wireframe de referência). */
export type RecommendationDismissKind = "adiar" | "ignorar";

export interface Recommendation {
  id: ID;
  title: string;
  priority: RecommendationPriority;
  /** Motivo curto (uma linha, exibido na fila) — doc 05 §8.5 "evidência". */
  reason: string;
  /** Evidência completa (exibida só ao expandir "Ver evidência" no painel de detalhe). */
  evidence: string;
  /** Confiança da IA na recomendação, 0-1 — doc 05 §8.5 "confiança". */
  confidence: number;
  actionKind: RecommendationActionKind;
  actionLabel: string;
  dismissKind: RecommendationDismissKind;
  status: RecommendationStatus;
  generatedByAgentId: ID;
  relatedCompanyId?: ID;
  relatedOpportunityId?: ID;
  relatedCommunicationId?: ID;
  relatedMeetingId?: ID;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Métricas agregadas de Meu Dia (KPIs com sparkline, doc 05 §9.2/§13) — como
// `aiBudget`/`syncStatus`, um agregado pré-computado: o histórico de eventos
// que sustentaria calcular tempo médio de resposta ou taxa de aprovação de
// IA ao longo do tempo não faz parte do subconjunto pragmático de entidades
// (item 14 do doc 08). "Pipeline sob responsabilidade" também vive aqui, não
// derivado de `opportunities` em tempo real, para manter as 4 métricas e
// seus sparklines consistentes entre si e estáveis para screenshot.
// ---------------------------------------------------------------------------

export interface TodaySparklineMetric {
  value: number;
  /** Variação percentual (métricas monetárias/tempo) — mutuamente exclusivo com `deltaPts`. */
  deltaPct?: number;
  /** Variação em pontos percentuais (métricas que já são um percentual) — mutuamente exclusivo com `deltaPct`. */
  deltaPts?: number;
  trend: "positivo" | "negativo";
  /** 8 pontos, escala arbitrária pequena (renderizados como sparkline SVG, doc 04). */
  sparkline: number[];
}

export interface TodayMetrics {
  pipelineOwned: TodaySparklineMetric & { currency: string };
  avgResponseTimeHours: TodaySparklineMetric;
  aiRecommendationApprovalRate: TodaySparklineMetric;
  stakeholderCoverage: { coveredCount: number; totalCount: number };
}

// ---------------------------------------------------------------------------
// Sessão (perspectiva do usuário atual — afeta navegação/permissões) e sync
// ---------------------------------------------------------------------------

export type SessionRole = "executivo" | "gestor" | "visualizador";

export interface SessionPermissions {
  canEdit: boolean;
  canApprove: boolean;
  canManageTeam: boolean;
  dataScope: "propria" | "equipe" | "organizacao";
}

export interface Session {
  currentUserId: ID;
  role: SessionRole;
  permissions: SessionPermissions;
}

export interface SyncStatus {
  inProgress: boolean;
  progressPct?: number;
  source?: string;
}

// ---------------------------------------------------------------------------
// Snapshot — o "banco" completo servido pelos handlers MSW para um cenário
// ---------------------------------------------------------------------------

export interface Snapshot {
  organization: Organization;
  teams: Team[];
  users: User[];
  economicGroups: EconomicGroup[];
  companies: Company[];
  people: Person[];
  pipelines: Pipeline[];
  opportunities: Opportunity[];
  leads: Lead[];
  communications: Communication[];
  threadMessages: ThreadMessage[];
  meetings: Meeting[];
  tasks: Task[];
  recommendations: Recommendation[];
  todayMetrics: TodayMetrics;
  agents: Agent[];
  integrations: Integration[];
  whatsappNumbers: WhatsappNumber[];
  subscription: Subscription;
  accessProfiles: AccessProfile[];
  aiAvailability: AIAvailability;
  aiBudget: AIBudget;
  agentMonthlyCosts: AgentMonthlyCost[];
  communicationAgentDetail: AgentDetail;
  approvals: Approval[];
  session: Session;
  syncStatus: SyncStatus;
  products: Product[];
  proposals: Proposal[];
}
