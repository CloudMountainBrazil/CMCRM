import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { assertBootstrapFlagSafe } from "./config/assert-bootstrap-flag.js";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { CriacaoSemRepetirInterceptor } from "./modules/shared/criacao-sem-repetir.interceptor.js";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { GlobalRateLimitGuard } from "./modules/shared/global-rate-limit.guard.js";
import { LicenseEnforcementGuard } from "./modules/platform-operations/license-enforcement.guard.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";
import { DbModule } from "./db/db.module.js";
import { ObservabilityLoggerModule } from "./observability/logger.module.js";
import { ActivitiesModule } from "./modules/activities/activities.module.js";
import { AiAgentsModule } from "./modules/ai-agents/ai-agents.module.js";
import { AiActionsModule } from "./modules/ai-actions/ai-actions.module.js";
import { AiActionExecutionModule } from "./modules/ai-action-execution/ai-action-execution.module.js";
import { AiAutonomyModule } from "./modules/ai-autonomy/ai-autonomy.module.js";
import { AccountObjectionsModule } from "./modules/account-objections/account-objections.module.js";
import { CalendarEventsModule } from "./modules/calendar-events/calendar-events.module.js";
import { AiKnowledgeModule } from "./modules/ai-knowledge/ai-knowledge.module.js";
import { AiMemoryModule } from "./modules/ai-memory/ai-memory.module.js";
import { AiRunsModule } from "./modules/ai-runs/ai-runs.module.js";
import { AnalyticsModule } from "./modules/analytics/analytics.module.js";
import { ApprovalsModule } from "./modules/approvals/approvals.module.js";
import { AuditModule } from "./modules/audit/audit.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { AutomationsModule } from "./modules/automations/automations.module.js";
import { BillingModule } from "./modules/billing/billing.module.js";
import { CommunicationsModule } from "./modules/communications/communications.module.js";
import { CompaniesModule } from "./modules/companies/companies.module.js";
import { CustomFieldsModule } from "./modules/custom-fields/custom-fields.module.js";
import { VerticalsModule } from "./modules/verticals/verticals.module.js";
import { CompanyProductsModule } from "./modules/company-products/company-products.module.js";
import { CnpjEnrichmentModule } from "./modules/cnpj-enrichment/cnpj-enrichment.module.js";
import { EnrichmentModule } from "./modules/enrichment/enrichment.module.js";
import { DocumentsModule } from "./modules/documents/documents.module.js";
import { EconomicGroupsModule } from "./modules/economic-groups/economic-groups.module.js";
import { HealthModule } from "./modules/health/health.module.js";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { IntegrationsModule } from "./modules/integrations/integrations.module.js";
import { JobsModule } from "./modules/jobs/jobs.module.js";
import { LeadsModule } from "./modules/leads/leads.module.js";
import { MeetingsModule } from "./modules/meetings/meetings.module.js";
import { PrivacyModule } from "./modules/privacy/privacy.module.js";
import { PasswordPolicyModule } from "./modules/password-policy/password-policy.module.js";
import { NotificationsModule } from "./modules/notifications/notifications.module.js";
import { OpportunitiesModule } from "./modules/opportunities/opportunities.module.js";
import { TeamInboxModule } from "./modules/team-inbox/team-inbox.module.js";
import { OpportunityMessagingModule } from "./modules/opportunity-messaging/opportunity-messaging.module.js";
import { OpportunityProductsModule } from "./modules/opportunity-products/opportunity-products.module.js";
import { OrganizationsModule } from "./modules/organizations/organizations.module.js";
import { PeopleModule } from "./modules/people/people.module.js";
import { RecordPhotosModule } from "./modules/record-photos/record-photos.module.js";
import { PermissionsModule } from "./modules/permissions/permissions.module.js";
import { PipelinesModule } from "./modules/pipelines/pipelines.module.js";
import { PlatformOperationsModule } from "./modules/platform-operations/platform-operations.module.js";
import { SystemHealthModule } from "./modules/system-health/system-health.module.js";
import { PresalesModule } from "./modules/presales/presales.module.js";
import { PresalesInboundModule } from "./modules/presales-inbound/presales-inbound.module.js";
import { CmiamIntegrationModule } from "./modules/cmiam-integration/cmiam-integration.module.js";
import { CmpexModule } from "./modules/cmpex/cmpex.module.js";
import { ValueTrailModule } from "./modules/value-trail/value-trail.module.js";
import { ProductsModule } from "./modules/products/products.module.js";
import { ProposalsModule } from "./modules/proposals/proposals.module.js";
import { StakeholdersModule } from "./modules/stakeholders/stakeholders.module.js";
import { ReportDefinitionsModule } from "./modules/report-definitions/report-definitions.module.js";
import { AiAnalysisModule } from "./modules/ai-analysis/ai-analysis.module.js";
import { CopilotModule } from "./modules/copilot/copilot.module.js";
import { SalesTargetsModule } from "./modules/sales-targets/sales-targets.module.js";
import { DedupModule } from "./modules/dedup/dedup.module.js";
import { SearchModule } from "./modules/search/search.module.js";
import { TasksModule } from "./modules/tasks/tasks.module.js";
import { TodayModule } from "./modules/today/today.module.js";
import { UsersTeamsModule } from "./modules/users-teams/users-teams.module.js";
import { ReportProblemModule } from "./modules/report-problem/report-problem.module.js";
import { RadarModule } from "./modules/radar/radar.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: assertBootstrapFlagSafe }),
    // Fase 10 (doc 10 §6): barramento de evento real, único jeito de `ApprovalsService`
    // (categoria 'ia') notificar `ai-agents` do efeito de uma decisão sem import circular
    // (`approvals` nunca importa `ai-agents` de volta) — ver nota de arquitetura em
    // `approvals.service.ts`. Global (`isGlobal` default do `forRoot()`), nenhum outro
    // módulo precisa reimportar para usar `@OnEvent`/`EventEmitter2`.
    EventEmitterModule.forRoot(),
    // Fase 6 (doc 10 §3): logs estruturados globais — precisa vir cedo (antes dos módulos
    // de negócio) só por convenção de leitura, `nestjs-pino` já é global por si
    // (`Global()` interno do pacote), a ordem aqui não afeta o boot.
    ObservabilityLoggerModule,
    DbModule,
    // F4 do doc 17: a autenticação própria. Antes de `IdentityModule` porque é dele que
    // `IdentityModule` depende agora (o `JwtAuthGuard` verifica o token com `SessionTokenService`),
    // e não o contrário — o Nest não exige a ordem, a leitura sim.
    AuthModule,
    IdentityModule,
    PermissionsModule,
    UsersTeamsModule,
    OrganizationsModule,
    CustomFieldsModule,
    VerticalsModule,
    AutomationsModule,
    CompaniesModule,
    CnpjEnrichmentModule,
    EnrichmentModule,
    PeopleModule,
    RecordPhotosModule,
    EconomicGroupsModule,
    PipelinesModule,
    OpportunitiesModule,
    LeadsModule,
    ActivitiesModule,
    TasksModule,
    CommunicationsModule,
    DocumentsModule,
    OpportunityMessagingModule,
    TeamInboxModule,
    MeetingsModule,
    IntegrationsModule,
    CalendarEventsModule,
    ProductsModule,
    ProposalsModule,
    StakeholdersModule,
    OpportunityProductsModule,
    CompanyProductsModule,
    ApprovalsModule,
    AiRunsModule,
    AiKnowledgeModule,
    AiMemoryModule,
    AiAgentsModule,
    AiActionsModule,
    AiActionExecutionModule,
    AiAutonomyModule,
    AccountObjectionsModule,
    AuditModule,
    SalesTargetsModule,
    DedupModule,
    SearchModule,
    AnalyticsModule,
    ReportDefinitionsModule,
    AiAnalysisModule,
    CopilotModule,
    TodayModule,
    PlatformOperationsModule,
    SystemHealthModule,
    PresalesModule,
    PresalesInboundModule,
    CmiamIntegrationModule,
    CmpexModule,
    ValueTrailModule,
    BillingModule,
    HealthModule,
    NotificationsModule,
    JobsModule,
    PrivacyModule,
    PasswordPolicyModule,
    ReportProblemModule,
    RadarModule,
  ],
  providers: [
    // Fase 6 (doc 10 §3): toda exceção não tratada por um handler passa a gerar uma linha
    // de log estruturado (nunca só o `console.error` implícito do Nest) — ver
    // `all-exceptions.filter.ts`.
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    /**
     * Fase 3 do doc 14 (escopo 5 / auditoria A10) — **rate limit global**, que não existia: havia
     * dois guards ad-hoc protegendo uma rota cada (CNPJ e copiloto) e todo o resto da API era
     * ilimitado. Registrado como `APP_GUARD` justamente para valer em toda rota por default, em vez
     * de depender de alguém lembrar de anotar cada controller novo.
     *
     * Rotas caras usam `@HeavyRoute()` e caem numa cota muito mais apertada — a exportação de
     * tenant é a primeira (§4.3 item 7).
     */
    { provide: APP_GUARD, useClass: GlobalRateLimitGuard },
    /**
     * QA E2E 08/11/2026 (INT-022/INT-023) — `block_mode` da licença (D-PROXY-IA-SUSPENSA /
     * D-INT-SUSPENSAO, dono, 08/11/2026) era só armazenado e exibido: nenhum guard recusava
     * nada a partir dele. `APP_GUARD` pelo mesmo motivo de `GlobalRateLimitGuard` — precisa
     * valer em toda rota por default, inclusive a interna que o worker usa para executar ação
     * automática por conta do usuário (ver o guard para o allowlist completo).
     */
    { provide: APP_GUARD, useClass: LicenseEnforcementGuard },
    // CMCRM-LOTE24: ponto único contra a criação repetida (cabeçalho Idempotency-Key).
    { provide: APP_INTERCEPTOR, useClass: CriacaoSemRepetirInterceptor },
  ],
})
export class AppModule {}
