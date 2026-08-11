import { Body, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { CreateTeamDto } from "./dto/create-team.dto.js";
import { UsersTeamsService } from "./users-teams.service.js";

@ApiTags("users-teams")
@Controller("teams")
export class TeamsController {
  constructor(@Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista equipes reais da organização do tenant autenticado" })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.usersTeams.listTeams(tenantContext);
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Cria uma equipe real. Restrito a org_admin — 403 real caso contrário.",
  })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateTeamDto) {
    return this.usersTeams.createTeam(tenantContext, dto);
  }
}
