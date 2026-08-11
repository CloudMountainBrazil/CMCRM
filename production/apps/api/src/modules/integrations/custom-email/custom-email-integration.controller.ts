import { Body, Controller, Delete, Get, Inject, Patch, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../../permissions/org-admin.guard.js";
import { CustomEmailIntegrationService } from "./custom-email-integration.service.js";
import { CustomEmailConnectionDto } from "./dto/custom-email-connection.dto.js";

/**
 * Fase 12 (doc 12): dois grupos de rotas para o mesmo recurso (`integration_custom_email_connections`),
 * um por escopo — `/organization` (compartilhada, só `org_admin`) e `/me` (pessoal, qualquer
 * usuário autenticado, sempre sobre a própria conexão — `viewerEmail` nunca é um parâmetro que
 * o chamador escolhe). `PATCH` testa a conexão de verdade (handshake IMAP+SMTP real) antes de
 * salvar — nunca persiste uma credencial não verificada.
 */
@ApiTags("integrations")
@Controller("integrations/custom-email")
export class CustomEmailIntegrationController {
  constructor(
    @Inject(CustomEmailIntegrationService) private readonly service: CustomEmailIntegrationService,
  ) {}

  @Get("organization")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Status real da conexão IMAP/SMTP compartilhada da organização" })
  getOrgConnection(@TenantCtx() tenantContext: TenantContext) {
    return this.service.getOrgConnection(tenantContext);
  }

  @Patch("organization")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Testa (handshake IMAP+SMTP real) e salva a conexão compartilhada da organização — 400 real se a credencial não autenticar",
  })
  saveOrgConnection(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: CustomEmailConnectionDto,
  ) {
    return this.service.saveOrgConnection(tenantContext, dto);
  }

  @Delete("organization")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Desconecta a conexão compartilhada da organização" })
  disconnectOrgConnection(@TenantCtx() tenantContext: TenantContext) {
    return this.service.disconnectOrg(tenantContext);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Status real da conexão IMAP/SMTP pessoal do usuário autenticado" })
  getPersonalConnection(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.service.getPersonalConnection(tenantContext, viewerEmail);
  }

  @Patch("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Testa (handshake IMAP+SMTP real) e salva a conexão pessoal do usuário autenticado — 400 real se a credencial não autenticar",
  })
  savePersonalConnection(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CustomEmailConnectionDto,
  ) {
    return this.service.savePersonalConnection(tenantContext, viewerEmail, dto);
  }

  @Delete("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Desconecta a conexão pessoal do usuário autenticado" })
  disconnectPersonalConnection(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.service.disconnectPersonal(tenantContext, viewerEmail);
  }
}
