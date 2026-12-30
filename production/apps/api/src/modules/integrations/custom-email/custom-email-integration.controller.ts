import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../../permissions/org-admin.guard.js";
import { CustomEmailIntegrationService } from "./custom-email-integration.service.js";
import { OrganizationSmtpDto } from "./dto/custom-email-connection.dto.js";

/**
 * O servidor de envio (SMTP) da organização, só para o Administrador. As rotas `/me` (caixa
 * pessoal) saíram (R1-02).
 */
@ApiTags("integrations")
@Controller("integrations/custom-email")
@UseGuards(JwtAuthGuard, OrgAdminGuard)
@ApiBearerAuth()
export class CustomEmailIntegrationController {
  constructor(
    @Inject(CustomEmailIntegrationService) private readonly service: CustomEmailIntegrationService,
  ) {}

  @Get("organization")
  @ApiOperation({ summary: "Servidor de envio da organização (sem a senha)" })
  getOrgConnection(@TenantCtx() tenantContext: TenantContext) {
    return this.service.getOrgConnection(tenantContext);
  }

  @Patch("organization")
  @ApiOperation({
    summary: "Testa a conexão SMTP e salva o servidor de envio; 400 se não autenticar",
  })
  saveOrgConnection(@TenantCtx() tenantContext: TenantContext, @Body() dto: OrganizationSmtpDto) {
    return this.service.saveOrgConnection(tenantContext, dto);
  }

  @Post("organization/test")
  @HttpCode(200)
  @ApiOperation({ summary: "Envia um e-mail de teste para quem pediu" })
  testOrgConnection(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.service.testOrgConnection(tenantContext, viewerEmail);
  }

  @Delete("organization")
  @ApiOperation({ summary: "Remove o servidor de envio da organização" })
  disconnectOrgConnection(@TenantCtx() tenantContext: TenantContext) {
    return this.service.disconnectOrg(tenantContext);
  }
}
