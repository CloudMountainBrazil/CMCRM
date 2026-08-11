import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { InviteUserDto } from "./dto/invite-user.dto.js";
import { UpdateMyProfileDto } from "./dto/update-my-profile.dto.js";
import { UpdateUserAssignmentDto } from "./dto/update-user-assignment.dto.js";
import { UsersTeamsService } from "./users-teams.service.js";

@ApiTags("users-teams")
@Controller("users")
export class UsersController {
  constructor(@Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista usuários reais da organização do tenant autenticado" })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.usersTeams.listUsers(tenantContext);
  }

  @Patch("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Atualiza o PRÓPRIO perfil (telefone/cargo, usados na assinatura de e-mail) — qualquer usuário autenticado edita a si mesmo, sem exigir org_admin.",
  })
  updateMyProfile(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: UpdateMyProfileDto,
  ) {
    return this.usersTeams.updateMyProfile(tenantContext, viewerEmail, dto);
  }

  @Post("invite")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Convida um usuário real (cria no Keycloak com senha temporária + linha em users). Restrito a org_admin — 403 real caso contrário.",
  })
  invite(@TenantCtx() tenantContext: TenantContext, @Body() dto: InviteUserDto) {
    return this.usersTeams.inviteUser(tenantContext, dto);
  }

  @Patch(":id/assignment")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Atribui equipe/perfil de acesso reais a um usuário existente. Restrito a org_admin.",
  })
  updateAssignment(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateUserAssignmentDto,
  ) {
    return this.usersTeams.updateUserAssignment(tenantContext, id, dto);
  }
}
