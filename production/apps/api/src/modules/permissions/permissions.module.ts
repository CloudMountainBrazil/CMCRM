import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { AiGovernanceGuard } from "./ai-governance.guard.js";
import { BusinessWriteGuard } from "./business-write.guard.js";
import { OrgAdminGuard } from "./org-admin.guard.js";
import { ApprovalTiersService } from "./approval-tiers.service.js";
import { ApprovalTiersController } from "./approval-tiers.controller.js";
import { PermissionProfilesController } from "./permission-profiles.controller.js";
import { PermissionProfilesService } from "./permission-profiles.service.js";
import { ReportsViewGuard } from "./reports-view.guard.js";
import { SalesTargetWriteGuard } from "./sales-target-write.guard.js";

@Module({
  imports: [IdentityModule],
  controllers: [PermissionProfilesController, ApprovalTiersController],
  providers: [
    PermissionProfilesService,
    // Fase 3 (doc 14 §2, escopo 5) — alçadas de aprovação em faixas. Mora aqui porque alçada é
    // autorização por valor, a mesma classe de decisão do `CAPABILITY_CATALOG`, e tanto
    // `proposals` quanto `approvals` já importam este módulo pelos guards.
    ApprovalTiersService,
    OrgAdminGuard,
    BusinessWriteGuard,
    AiGovernanceGuard,
    SalesTargetWriteGuard,
    ReportsViewGuard,
  ],
  exports: [
    PermissionProfilesService,
    ApprovalTiersService,
    OrgAdminGuard,
    BusinessWriteGuard,
    AiGovernanceGuard,
    SalesTargetWriteGuard,
    ReportsViewGuard,
  ],
})
export class PermissionsModule {}
