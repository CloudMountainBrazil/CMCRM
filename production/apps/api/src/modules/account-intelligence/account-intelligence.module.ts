import { Module } from "@nestjs/common";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { PeopleModule } from "../people/people.module.js";
import { AccountFactsService } from "./account-facts.service.js";
import { AccountIntelligenceService } from "./account-intelligence.service.js";
import { AccountIntelligenceTemporalClientService } from "./account-intelligence-temporal-client.service.js";

/**
 * Dono da orquestração de inteligência de conta (doc 12 §3 Fase 16; ampliado na Fase 6 do doc
 * 14) — sem controller próprio (as rotas HTTP vivem em `CompaniesController`, que já valida a
 * empresa via `CompaniesService` antes de chamar este módulo). Importa só módulos-folha
 * (`PeopleModule`/`AiRunsModule`, nenhum importa `CompaniesModule`) — deliberado,
 * para `CompaniesModule` poder importar este módulo sem fechar um ciclo.
 */
@Module({
  imports: [PeopleModule, AiRunsModule],
  providers: [
    AccountIntelligenceService,
    AccountFactsService,
    AccountIntelligenceTemporalClientService,
  ],
  exports: [AccountIntelligenceService, AccountFactsService],
})
export class AccountIntelligenceModule {}
