import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { DeactivateUserDto } from "./dto/deactivate-user.dto.js";
import { InviteUserDto } from "./dto/invite-user.dto.js";
import { RemoveUserDto } from "./dto/remove-user.dto.js";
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
  @ApiQuery({
    name: "includeInactive",
    required: false,
    description:
      "true devolve também desativados e removidos (tela de Administração). Padrão false — listas de atribuição só enxergam quem pode receber trabalho.",
  })
  @ApiOperation({ summary: "Lista usuários reais da organização do tenant autenticado" })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("includeInactive") includeInactive?: string,
  ) {
    return this.usersTeams.listUsers(tenantContext, {
      includeInactive: includeInactive === "true",
    });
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

  // Fase 9 do doc 14 (D32): designa o e-mail mestre da organização — quem é responsável por
  // gerenciar aquela instalação. Alvo precisa já ser org_admin ativo (400 caso contrário);
  // atômico (desliga o mestre anterior, liga o novo). Restrito a org_admin, como toda ação
  // desta categoria.
  @Post(":id/master")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Designa este usuário como o e-mail mestre da organização (precisa já ser org_admin ativo). Restrito a org_admin.",
  })
  setMasterEmail(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.setMasterEmail(tenantContext, id);
  }

  @Post(":id/deactivate")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Desativa um usuário: revoga a sessão e desabilita a conta no Keycloak, bloqueia o token já emitido, opcionalmente reatribui a carteira. Reversível. Restrito a org_admin.",
  })
  deactivate(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: DeactivateUserDto,
  ) {
    return this.usersTeams.deactivateUser(tenantContext, id, dto);
  }

  @Post(":id/reactivate")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Reativa um usuário desativado (reabilita a conta no Keycloak). Restrito a org_admin.",
  })
  reactivate(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.usersTeams.reactivateUser(tenantContext, id);
  }

  // POST (e não DELETE) de propósito: remover carrega um corpo — para quem vai a carteira —
  // e não é uma exclusão de linha, e sim uma transição de estado com anonimização.
  @Post(":id/remove")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Remove um usuário em definitivo: apaga a conta no Keycloak e anonimiza os dados pessoais, preservando o histórico de quem fez o quê. Irreversível. Restrito a org_admin.",
  })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: RemoveUserDto,
  ) {
    return this.usersTeams.removeUser(tenantContext, id, dto);
  }
}
