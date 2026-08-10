import { Module } from "@nestjs/common";
import { AiRunsModule } from "../ai-runs/ai-runs.module.js";
import { PeopleModule } from "../people/people.module.js";
import { AccountIntelligenceService } from "./account-intelligence.service.js";
import { AccountIntelligenceTemporalClientService } from "./account-intelligence-temporal-client.service.js";

/**
 * Dono da orquestração de inteligência de conta (doc 12 §3 Fase 16) — sem controller próprio
 * (as rotas HTTP vivem em `CompaniesController`, que já valida a empresa via
 * `CompaniesService` antes de chamar este módulo). Importa só módulos-folha
 * (`PeopleModule`/`AiRunsModule`, nenhum dos dois importa `CompaniesModule`) — deliberado,
 * para `CompaniesModule` poder importar este módulo sem fechar um ciclo.
 */
@Module({
  imports: [PeopleModule, AiRunsModule],
  providers: [AccountIntelligenceService, AccountIntelligenceTemporalClientService],
  exports: [AccountIntelligenceService],
})
export class AccountIntelligenceModule {}
