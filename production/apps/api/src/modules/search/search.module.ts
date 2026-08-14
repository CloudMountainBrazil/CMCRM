import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { SearchController } from "./search.controller.js";
import { SearchService } from "./search.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
