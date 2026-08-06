import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProposalsModule } from "../proposals/proposals.module.js";
import { ApprovalDeciderGuard } from "./approval-decider.guard.js";
import { ApprovalsController } from "./approvals.controller.js";
import { ApprovalsService } from "./approvals.service.js";

/** Depende de ProposalsModule numa única direção (doc 10 §6, Fase 9) — ProposalsModule nunca importa este módulo de volta. */
@Module({
  imports: [IdentityModule, PermissionsModule, ProposalsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalDeciderGuard],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
