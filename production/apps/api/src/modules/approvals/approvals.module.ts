import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProposalsModule } from "../proposals/proposals.module.js";
import { ApprovalDeciderGuard } from "./approval-decider.guard.js";
import { ApprovalsController } from "./approvals.controller.js";
import { ApprovalsService } from "./approvals.service.js";

/**
 * Depende de `ProposalsModule`/`LeadsModule` numa única direção (doc 10 §6, Fases 9/10) —
 * nenhum dos dois importa este módulo de volta. `LeadsModule` entra na Fase 10 só para
 * `ApprovalsService` herdar o recorte de visibilidade de `leads` na categoria 'ia' (mesmo
 * raciocínio já usado com `ProposalsModule` na Fase 9) — `EventEmitterModule` (global,
 * registrado em `AppModule`) é o mecanismo real que evita `approvals` precisar importar
 * `ai-agents` para o EFEITO de uma decisão 'ia' (ver `approvals.service.ts`).
 */
@Module({
  imports: [IdentityModule, PermissionsModule, ProposalsModule, LeadsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalDeciderGuard],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
