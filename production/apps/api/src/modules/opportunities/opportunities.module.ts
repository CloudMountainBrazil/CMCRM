import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { OpportunitiesController } from "./opportunities.controller.js";
import { OpportunitiesService } from "./opportunities.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, ValueTrailModule],
  controllers: [OpportunitiesController],
  providers: [OpportunitiesService],
  exports: [OpportunitiesService],
})
export class OpportunitiesModule {}
