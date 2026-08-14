import { Module } from "@nestjs/common";
import { DedupModule } from "../dedup/dedup.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PeopleController } from "./people.controller.js";
import { PeopleService } from "./people.service.js";

@Module({
  imports: [DedupModule, IdentityModule, PermissionsModule],
  controllers: [PeopleController],
  providers: [PeopleService],
  exports: [PeopleService],
})
export class PeopleModule {}
