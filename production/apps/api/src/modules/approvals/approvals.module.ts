import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProposalsModule } from "../proposals/proposals.module.js";
import { ApprovalDeciderGuard } from "./approval-decider.guard.js";
import { ApprovalsController } from "./approvals.controller.js";
import { ApprovalsService } from "./approvals.service.js";

/**
 * Depende de `ProposalsModule`/`LeadsModule`/`OpportunitiesModule`/`CompaniesModule` (desde
 * doc 12 §3 Fase 13) numa única direção (doc 10 §6, Fases 9/10; `OpportunitiesModule` desde
 * doc 12 §3 Fase 17) — nenhum deles importa este módulo de volta. `LeadsModule`/
 * `OpportunitiesModule`/`CompaniesModule` entram só para `ApprovalsService` herdar o recorte
 * de visibilidade de `leads`/`opportunities`/`companies` na categoria 'ia' (mesmo raciocínio
 * já usado com `ProposalsModule` na Fase 9) — `EventEmitterModule` (global, registrado em
 * `AppModule`) é o mecanismo real que evita `approvals` precisar importar `ai-agents` para o
 * EFEITO de uma decisão 'ia' (ver `approvals.service.ts`).
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    ProposalsModule,
    LeadsModule,
    OpportunitiesModule,
    CompaniesModule,
  ],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalDeciderGuard],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
