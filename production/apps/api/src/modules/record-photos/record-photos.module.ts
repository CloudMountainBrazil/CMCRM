import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { EconomicGroupsModule } from "../economic-groups/economic-groups.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { RecordPhotosController } from "./record-photos.controller.js";
import { RecordPhotosService } from "./record-photos.service.js";

@Module({
  imports: [CompaniesModule, EconomicGroupsModule, IdentityModule, PeopleModule, PermissionsModule],
  controllers: [RecordPhotosController],
  providers: [RecordPhotosService],
})
export class RecordPhotosModule {}
