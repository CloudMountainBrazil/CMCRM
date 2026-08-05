import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TasksController } from "./tasks.controller.js";
import { TasksService } from "./tasks.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, CompaniesModule, OpportunitiesModule, PeopleModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
