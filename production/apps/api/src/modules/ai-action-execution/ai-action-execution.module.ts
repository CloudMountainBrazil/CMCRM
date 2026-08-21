import { Module } from "@nestjs/common";
import { AccountObjectionsModule } from "../account-objections/account-objections.module.js";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { DedupModule } from "../dedup/dedup.module.js";
import { CommunicationsModule } from "../communications/communications.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AiActionExecutorService } from "./ai-action-executor.service.js";

/**
 * Fase 1 do doc 20 — módulo próprio para o executor de ação de IA, e não um pedaço de
 * `ai-agents`, por uma razão de dependência concreta: quem precisa dele agora são DOIS módulos
 * (`ai-agents`, pelo listener de aprovação, e `ai-autonomy`, pelo contrato de ação automática),
 * e fazer `ai-autonomy` importar `AiAgentsModule` arrastaria junto controller, credenciais de
 * provedor e cliente Temporal — nada disso tem a ver com executar o efeito de uma ação.
 *
 * Sem ciclo: este módulo importa só os módulos donos das entidades que o efeito toca, e nenhum
 * deles importa `ai-agents`/`ai-autonomy` de volta.
 */
@Module({
  imports: [
    AiRunsModule,
    TasksModule,
    LeadsModule,
    OpportunitiesModule,
    CommunicationsModule,
    PeopleModule,
    AccountObjectionsModule,
    // Fase 3 do doc 20 — o merge de duplicata é do módulo dono, nunca reimplementado aqui.
    DedupModule,
  ],
  providers: [AiActionExecutorService],
  exports: [AiActionExecutorService],
})
export class AiActionExecutionModule {}
