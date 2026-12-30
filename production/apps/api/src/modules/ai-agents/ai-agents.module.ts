import { Module } from "@nestjs/common";
import { AccountObjectionsModule } from "../account-objections/account-objections.module.js";
import { AiActionExecutionModule } from "../ai-action-execution/ai-action-execution.module.js";
import { AiKnowledgeModule } from "../ai-knowledge/ai-knowledge.module.js";
import { AiMemoryModule } from "../ai-memory/ai-memory.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { CommunicationsModule } from "../communications/communications.module.js";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AiAgentsController } from "./ai-agents.controller.js";
import { AiCostNoticeService } from "./ai-cost-notice.service.js";
import { AiAgentsService } from "./ai-agents.service.js";
import { AiAgentsTemporalClientService } from "./ai-agents-temporal-client.service.js";
import { AiApprovalDecisionListener } from "./ai-approval-decision.listener.js";

/**
 * Dono de `ai_agent_settings` e da configuração `organizations.ai_*` (doc 10 §2 item 3, Fase
 * 10). Importa `LeadsModule`/`OpportunitiesModule`/`CompaniesModule`/`TasksModule` (mais
 * antigos, permitido pela regra de módulo) para validar posse de alvo e executar o efeito
 * real de uma sugestão aprovada — nenhum deles importa `ai-agents` de volta. Note que este
 * módulo NÃO precisa importar `ApprovalsModule`: a criação da sugestão é um INSERT direto na
 * Activity do Temporal (processo separado, sem DI), e a reação à decisão é via
 * `EventEmitter2`/`@OnEvent` (`AiApprovalDecisionListener`), não uma chamada de serviço —
 * ver nota de arquitetura em `approvals.service.ts`.
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    LeadsModule,
    OpportunitiesModule,
    CompaniesModule,
    TasksModule,
    AiRunsModule,
    AiKnowledgeModule,
    AiMemoryModule,
    CommunicationsModule,
    PeopleModule,
    AccountObjectionsModule,
    // Fase 1 do doc 20 — o efeito real de cada actionType mora aqui, e é o MESMO que o
    // caminho automático usa.
    AiActionExecutionModule,
  ],
  controllers: [AiAgentsController],
  providers: [
    AiAgentsService,
    // Fase 4 do doc 14 (D11/D17) — `AiCredentialsService` foi removido: a chave própria da
    // organização não tem mais caminho de produção (todo consumo passa pelo ai-proxy do
    // CMSaaS), e quem quiser usar chave própria a cadastra lá, em
    // `InstallationAiProviderCredential`.
    AiAgentsTemporalClientService,
    AiCostNoticeService,
    AiApprovalDecisionListener,
  ],
  exports: [AiAgentsService],
})
export class AiAgentsModule {}
