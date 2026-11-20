import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { GrantSessionBlockGuard } from "../cmiam-contingency/grant-session-block.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { ManagedModeBlockGuard } from "../cmiam-integration/managed-mode-block.guard.js";
import { CreateTeamDto } from "./dto/create-team.dto.js";
import { SetTeamActiveDto, UpdateTeamDto } from "./dto/update-team.dto.js";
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
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Cria uma equipe real. Restrito a org_admin — 403 real caso contrário.",
  })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateTeamDto) {
    return this.usersTeams.createTeam(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Renomeia a equipe, ajusta a descrição e troca o gestor. Restrito a org_admin.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.usersTeams.updateTeam(tenantContext, id, dto);
  }

  @Patch(":id/active")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Ativa/desativa a equipe. Desativar não apaga histórico — só tira a equipe das listas de atribuição. Restrito a org_admin.",
  })
  setActive(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: SetTeamActiveDto,
  ) {
    return this.usersTeams.setTeamActive(tenantContext, id, dto.isActive);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exclui a equipe. Recusa enquanto houver usuário vinculado (o SET NULL da FK desvincularia todo mundo em silêncio). Restrito a org_admin.",
  })
  remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.deleteTeam(tenantContext, id);
  }
}
