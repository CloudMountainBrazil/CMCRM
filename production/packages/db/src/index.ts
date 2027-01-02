export { createDb, createPool, registrarErroDoPool } from "./db.js";
export {
  migrateWithLimits,
  MIGRATION_LOCK_TIMEOUT_MS,
  MIGRATION_RETRIES,
  MIGRATION_STATEMENT_TIMEOUT_MS,
} from "./migrate-limits.js";
export { whereOpportunityNotDeleted } from "./query-scopes.js";
export { closingDates } from "./closing-date.js";
export { passagemNaoRepetida } from "./stage-history.js";
export { registrarCertame, oportunidadesDiretas, oportunidadeDireta } from "./certame.js";
export type { CertameInformado, CertameRegistrado, FonteDoCertame } from "./certame.js";
export { fusoDaOrganizacao, inicioDoPeriodo, fimDoPeriodo, mesNoFuso } from "./periodo.js";
export { withTenant, withScheduler, withAuth, antesDoCommit } from "./tenant-context.js";
export type { TenantContext } from "./tenant-context.js";
export { RETENTION_DATA_TYPES, findRetentionDataType } from "./retention-catalog.js";
export { resolveCmsaasApiKey, maskedHintOf } from "./cmsaas-credential.js";
export {
  bloqueioEmVigor,
  dataLocalNoFuturo,
  decidirLicenca,
  formatoDeLicenca,
  licencaEhReplay,
  TOLERANCIA_DO_CMSAAS_MS,
  FUTURO_MAXIMO_MS,
} from "./license-state.js";
export type { BlockMode, RecusaDaLicenca, EntradaDaDecisao } from "./license-state.js";
export { linkDoPar } from "./par-link.js";
export {
  somaPendenteDoOutbox,
  proximoLote,
  montarCorpoDoLote,
  cabeNoLimite,
  decidirDesfechoDoLote,
  aplicarDesfechoDoLote,
  tentativasDoLote,
  USAGE_BATCH_MAX_ITENS,
  USAGE_BATCH_MAX_BYTES,
} from "./iacache.js";
export type { LinhaDoOutbox, LoteCongelado, DesfechoDoLote } from "./iacache.js";
export {
  resolveBudgetPeriod,
  reconcileWithBilled,
  readBudgetPeriod,
  peekBudgetUsage,
  currentBudgetUsage,
  addBudgetUsage,
  reconcileBudgetWithHeartbeat,
} from "./ai-budget.js";
export type {
  BudgetPeriod,
  BudgetPeriodSource,
  BudgetUsage,
  BillingCycleInput,
  HeartbeatReconcileResult,
} from "./ai-budget.js";
export type { CmsaasApiKeyResolution, CmsaasApiKeySource } from "./cmsaas-credential.js";
export {
  presalesBaseUrl,
  pairKeyHintOf,
  impressaoDaChaveDoPar,
  aplicarChaveDaLicenca,
  resolvePairKey,
  registrarVerificacao,
  lerEstadoDoPar,
  avaliarEstadoDoPar,
} from "./presales-pair.js";
export type { PresalesPairState, AvaliacaoDoPar } from "./presales-pair.js";
export { pelaCarteiraAtual, isOwnRowsProfile, OWN_ROWS_PROFILE_SLUGS } from "./carteira-atual.js";
export { aplicarChaveCmpexDaLicenca, resolveCmpexPairKey } from "./cmpex-pair.js";
export { chaveDoNome } from "./vertical-catalog.js";
export type { RetentionDataType } from "./retention-catalog.js";
export type {
  Database,
  OrganizationsTable,
  UsersTable,
  TeamsTable,
  PermissionProfilesTable,
  ProfileDataScope,
  PermissionProfileRow,
  CompaniesTable,
  PeopleTable,
  CompanyPeopleTable,
  PipelinesTable,
  DealType,
  PipelineHealthSnapshotsTable,
  PipelineHealthMetrics,
  SalesTargetsTable,
  TargetDirection,
  TargetSource,
  StagesTable,
  OpportunitiesTable,
  OpportunityStageHistoryTable,
  LeadsTable,
  SlaEventsTable,
  CnaeSecondaryEntry,
  EnrichedAddress,
  AccountIntelligenceSnapshotsTable,
  AccountHealthSnapshotsTable,
  AccountHealthMetrics,
  AccountVisitsTable,
  UserUiPreferencesTable,
  DailyBriefingsTable,
  AiAnalysisThreadsTable,
  AiAnalysisTurnsTable,
  AiAnalysisSchedulesTable,
  PlatformPresalesPairTable,
  PresalesDemandsTable,
  PresalesDemandDocumentsTable,
  PresalesDemandEventsTable,
  PresalesDemandProjectStateTable,
  PresalesInboundIdempotencyTable,
  PasswordPoliciesTable,
  PasswordHistoryTable,
  UserSessionsTable,
  PlatformOperatorsTable,
} from "./types.js";
export {
  avisoDeDemandas,
  descartarDemandaRetida,
  listarDemandasRetidas,
  PRAZO_MAXIMO_DEMANDA_NAO_ENTREGUE_DIAS,
  type DemandaRetida,
} from "./erasure-demands.js";
export {
  contarDemandasQueCitam,
  contarMensagensDeNegocioQueCitam,
  passaDoLimite,
} from "./erasure-text-scrub.js";
export {
  alcanceNoTexto,
  alcancePorNomes,
  nomesDoTitular,
  separarContatos,
  conversasDoTitular,
  avisosDasConversas,
  type AlcanceNoTexto,
} from "./erasure-alcance.js";
export {
  buildSubjectPatterns,
  identificaContato,
  scrubSubjectFreeText,
  scrubAndCheck,
  SCRUB_STEPS,
  buildMatcher,
  findSubjectMentions,
  countNamesakes,
  OTHER_PLACES,
  applyValueTrailScrub,
  FREE_TEXT_TARGETS,
  FORA_DO_ESQUECIMENTO,
  REMOVED_MARK,
} from "./erasure-text-scrub.js";
export type {
  SubjectIdentifiers,
  ScrubReport,
  SubjectMentions,
  Mention,
  ScrubOutcome,
} from "./erasure-text-scrub.js";
export {
  criarTrabalhoDeTexto,
  encerrarTrabalhoSemConferir,
  rodarTrabalhoDeTexto,
  lerTrabalhoDeTexto,
  listarTrabalhosDeTexto,
  repetirTrabalhoDeTexto,
  avisarTrocasParadas,
} from "./erasure-text-job.js";
export type { PurgaPendente, TrabalhoDeTexto } from "./erasure-text-job.js";
export { concluirPurga, alvoDaPurga, marcarAvisoDeParada } from "./erasure-text-job.js";
export {
  MOTIVOS_DE_ENCERRAMENTO,
  pedeConfirmacaoDePerda,
  ressalvaAoTitular,
} from "./encerramento.js";
export type { MotivoDeEncerramento } from "./encerramento.js";
export {
  appendErasure,
  readErasuresSince,
  verifyErasureLedger,
  erasureLedgerConfigFromEnv,
  GENESIS as ERASURE_LEDGER_GENESIS,
} from "./erasure-ledger.js";
export type {
  ErasureKind,
  ErasureOrigin,
  ErasureLedgerEntry,
  ErasureLedgerConfig,
  LedgerVerification,
} from "./erasure-ledger.js";

// D18 — keyset da chave de licença aplicado (migration 0143).
export { lerKeysetGuardado, gravarKeysetGuardado, type KeysetGuardado } from "./license-keyset.js";
export {
  PECAS_DA_TAREFA,
  temPeca,
  textoDeTarefaValido,
  montarTextoDaTarefa,
  resolveTaskAssignee,
  lerPecasDaTarefa,
} from "./automation-task.js";
export {
  AUTOMATION_CONDITION_OPS,
  CUSTOM_FIELD_CONDITION_FIELD_PATTERN,
  MAXIMO_DE_DIAS,
  avaliarPorNo,
  collectCustomFieldConditionIds,
  condicaoBemFormada,
  diaNoFuso,
  evaluateAutomationCondition,
  isCustomFieldConditionField,
  somarDias,
} from "./automation-condition.js";
export { situacaoDoPrazo } from "./task-due.js";
export {
  diaDaOrganizacao,
  diasDeAtrasoDoFechamento,
  fechamentoEmPortugues,
} from "./closing-calendar.js";
export type {
  AutomationCondition,
  AutomationConditionAll,
  AutomationConditionAny,
  AutomationConditionClause,
  AutomationConditionOp,
  ResultadoDaCondicao,
} from "./automation-condition.js";
export {
  AUTOMATION_NATIVE_FIELDS,
  CAMPOS_DE_DATA_NATIVOS,
  buildAutomationSnapshot,
  diffNativeFields,
  readNativeFields,
} from "./automation-snapshot.js";
export {
  DIAS_RECUPERADOS,
  LIMITE_POR_REGRA_NA_VARREDURA,
  contarQuePegariaHoje,
  enfileirarPorData,
  registrosComData,
} from "./automation-date.js";
export type { AlvoDeData, RegraDeData } from "./automation-date.js";
export type { EntidadeDaTarefa, Peca } from "./automation-task.js";
export {
  EXPORTED_TABLES,
  EXCLUDED_COLUMNS,
  EXCLUDED_TABLES_REASON,
  TENANT_EXPORT_FORMAT,
  TENANT_EXPORT_VERSION,
  canonicalizeExportData,
  escreverExportacao,
  linhaExportavel,
  redactAuditLogRow,
  redactAutomationRuleRow,
} from "./tenant-export.js";
export type { ExportedTable, TenantExportFile, TenantExportManifest } from "./tenant-export.js";
export {
  reservadorDeSaldoDeIa,
  liquidarReservaDeIa,
  conciliarReservasDeIa,
  FOLGA_DO_CAMBIO,
  ABERTA_ABANDONADA_MS,
  ESPERA_POR_CHEGADA_MS,
} from "./ai-reserva.js";
export type {
  Conciliacao,
  ConsultaPorChave,
  ContextoDaOperacao,
  MotivoDaRecusa,
  PedidoDeReserva,
  SaldoRecusado,
  SaldoReservado,
} from "./ai-reserva.js";
export {
  ChaveDeMensagensError,
  TextoIlegivelError,
  TEXTO_ILEGIVEL,
  versoesSemChave,
  lerTexto,
  abrirCampo,
  fecharCampo,
  cifrarTexto,
  decifrarTexto,
  cifrarMensagensAntigas,
  conferirChaveDeMensagens,
  contarEmClaro,
} from "./message-crypto.js";
export {
  resolveDocumentRowCondition,
  arquivoLiberado,
  type DocumentViewer,
} from "./document-scope.js";
export { scanWithClamav, type ScanResult, type ScanVerdict } from "./clamav.js";
export { resolveMeetingRowCondition } from "./meeting-scope.js";
export * from "./envios-cmpcp.js";
export { resolveOpportunityScopeCondition } from "./opportunity-scope.js";
export type { OpportunityViewerScope } from "./opportunity-scope.js";
export {
  PERFIS_COMERCIAIS_QUE_ATRIBUEM,
  PERFIS_COMERCIAIS_DONOS_DE_ADMIN,
  PERFIS_COMERCIAIS_QUE_TROCAM_DONO,
  perfilComercialPodeAtribuir,
  perfilComercialPodeSerDono,
  perfilComercialPodeTrocarDono,
  perfilComercialUsaFilaDeDono,
} from "./perfis-de-dono.js";
