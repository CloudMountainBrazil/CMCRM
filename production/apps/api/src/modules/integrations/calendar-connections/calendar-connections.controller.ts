import { Controller, Delete, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../../permissions/org-admin.guard.js";
import { CalendarConnectionsService } from "./calendar-connections.service.js";

/**
 * Fase 11.1 (doc 12): "Google Calendar" standalone, dois grupos de rotas por escopo — mesmo
 * desenho de `CustomEmailIntegrationController` (Fase 12): `/organization` (só `org_admin`) e
 * `/me` (qualquer usuário autenticado, sempre sobre a própria conexão).
 */
@ApiTags("integrations")
@Controller("integrations/calendar")
export class CalendarConnectionsController {
  constructor(
    @Inject(CalendarConnectionsService) private readonly service: CalendarConnectionsService,
  ) {}

  @Get("organization")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Status real da conexão Google Calendar standalone compartilhada da organização",
  })
  getOrgConnection(@TenantCtx() tenantContext: TenantContext) {
    return this.service.getOrgConnection(tenantContext);
  }

  @Post("organization/connect")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Inicia o OAuth real do Google Calendar standalone (organização) — 400 real se Google não configurado",
  })
  connectOrg(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.service.connectOrg(tenantContext, viewerEmail);
  }

  @Delete("organization")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Desconecta a conexão Google Calendar standalone da organização" })
  disconnectOrg(@TenantCtx() tenantContext: TenantContext) {
    return this.service.disconnectOrg(tenantContext);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Status real da conexão Google Calendar standalone pessoal do usuário autenticado",
  })
  getPersonalConnection(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.service.getPersonalConnection(tenantContext, viewerEmail);
  }

  @Post("me/connect")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Inicia o OAuth real do Google Calendar standalone (pessoal) — 400 real se Google não configurado",
  })
  connectPersonal(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.service.connectPersonal(tenantContext, viewerEmail);
  }

  @Delete("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Desconecta a conexão Google Calendar standalone pessoal do usuário autenticado",
  })
  disconnectPersonal(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.service.disconnectPersonal(tenantContext, viewerEmail);
  }
}
