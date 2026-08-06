import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DbModule } from "./db/db.module.js";
import { ActivitiesModule } from "./modules/activities/activities.module.js";
import { ApprovalsModule } from "./modules/approvals/approvals.module.js";
import { CommunicationsModule } from "./modules/communications/communications.module.js";
import { CompaniesModule } from "./modules/companies/companies.module.js";
import { DocumentsModule } from "./modules/documents/documents.module.js";
import { HealthModule } from "./modules/health/health.module.js";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { IntegrationsModule } from "./modules/integrations/integrations.module.js";
import { LeadsModule } from "./modules/leads/leads.module.js";
import { MeetingsModule } from "./modules/meetings/meetings.module.js";
import { OpportunitiesModule } from "./modules/opportunities/opportunities.module.js";
import { OrganizationsModule } from "./modules/organizations/organizations.module.js";
import { PeopleModule } from "./modules/people/people.module.js";
import { PermissionsModule } from "./modules/permissions/permissions.module.js";
import { PipelinesModule } from "./modules/pipelines/pipelines.module.js";
import { ProductsModule } from "./modules/products/products.module.js";
import { ProposalsModule } from "./modules/proposals/proposals.module.js";
import { TasksModule } from "./modules/tasks/tasks.module.js";
import { UsersTeamsModule } from "./modules/users-teams/users-teams.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    IdentityModule,
    PermissionsModule,
    UsersTeamsModule,
    OrganizationsModule,
    CompaniesModule,
    PeopleModule,
    PipelinesModule,
    OpportunitiesModule,
    LeadsModule,
    ActivitiesModule,
    TasksModule,
    CommunicationsModule,
    DocumentsModule,
    MeetingsModule,
    IntegrationsModule,
    ProductsModule,
    ProposalsModule,
    ApprovalsModule,
    HealthModule,
  ],
})
export class AppModule {}
