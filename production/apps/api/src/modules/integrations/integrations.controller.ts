import { Body, Controller, Delete, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { ConnectMicrosoftDto } from "./dto/connect-microsoft.dto.js";
import { IntegrationsService, type IntegrationProvider } from "./integrations.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("integrations")
@Controller("integrations")
export class IntegrationsController {
  constructor(@Inject(IntegrationsService) private readonly integrations: IntegrationsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Status real de conexão (Google Workspace/Microsoft 365) — sempre as 2 entradas, mesmo sem conexão nenhuma",
  })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.integrations.list(tenantContext);
  }

  @Post("google/connect")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Inicia o OAuth real do Google Workspace — 400 real se GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI ausentes (ADR 0008)",
  })
  connectGoogle(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.integrations.connectGoogle(tenantContext, viewerEmail);
  }

  @Post("microsoft/connect")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Inicia o OAuth real da Microsoft 365 — 400 real se MS_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI ausentes (ADR 0009)",
  })
  connectMicrosoft(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: ConnectMicrosoftDto,
  ) {
    return this.integrations.connectMicrosoft(tenantContext, viewerEmail, dto);
  }

  @Delete(":provider")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Desconecta real (limpa tokens cifrados e watches) — provider 'google' | 'microsoft'",
  })
  disconnect(
    @TenantCtx() tenantContext: TenantContext,
    @Param("provider") provider: IntegrationProvider,
  ) {
    return this.integrations.disconnect(tenantContext, provider);
  }
}
