import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProductsModule } from "../products/products.module.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { ProposalsController } from "./proposals.controller.js";
import { ProposalsService } from "./proposals.service.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    ProductsModule,
    ValueTrailModule,
  ],
  controllers: [ProposalsController],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
