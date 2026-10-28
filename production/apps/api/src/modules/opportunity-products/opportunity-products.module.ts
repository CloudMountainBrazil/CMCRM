import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ProductsModule } from "../products/products.module.js";
import { ProposalsModule } from "../proposals/proposals.module.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { OpportunityProductsController } from "./opportunity-products.controller.js";
import { OpportunityProductsService } from "./opportunity-products.service.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    ProductsModule,
    ProposalsModule,
    ValueTrailModule,
  ],
  controllers: [OpportunityProductsController],
  providers: [OpportunityProductsService],
  exports: [OpportunityProductsService],
})
export class OpportunityProductsModule {}
