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
import { CreatePermissionProfileDto } from "./dto/create-permission-profile.dto.js";
import { UpdatePermissionProfileDto } from "./dto/update-permission-profile.dto.js";
import { OrgAdminGuard } from "./org-admin.guard.js";
import { GrantSessionBlockGuard } from "../cmiam-contingency/grant-session-block.guard.js";
import { ManagedModeBlockGuard } from "../cmiam-integration/managed-mode-block.guard.js";
import { PermissionProfilesService } from "./permission-profiles.service.js";

@ApiTags("permissions")
@Controller("permission-profiles")
export class PermissionProfilesController {
  constructor(
    @Inject(PermissionProfilesService)
    private readonly permissionProfiles: PermissionProfilesService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Perfis de acesso da organização (leitura para qualquer membro autenticado — a tela de convite precisa listar).",
  })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.permissionProfiles.list(tenantContext);
  }

  @Get("capabilities")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo de capacidades que os guards aplicam de verdade — fonte única da matriz de permissões na tela de perfis.",
  })
  capabilities() {
    return this.permissionProfiles.capabilityCatalog();
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria um perfil de acesso da organização. Restrito a org_admin." })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreatePermissionProfileDto) {
    return this.permissionProfiles.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita nome, cargo e capacidades de um perfil (inclusive os de sistema). Restrito a org_admin.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdatePermissionProfileDto,
  ) {
    return this.permissionProfiles.update(tenantContext, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, GrantSessionBlockGuard, ManagedModeBlockGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exclui um perfil criado pela organização. Perfil de sistema ou em uso por algum usuário recusa. Restrito a org_admin.",
  })
  remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.permissionProfiles.remove(tenantContext, id);
  }
}
