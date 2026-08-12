import { Body, Controller, Delete, Get, Inject, Param, Post, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { ConfigureIntegrationDto } from "./dto/configure-integration.dto.js";
import { ConnectMicrosoftDto } from "./dto/connect-microsoft.dto.js";
import { IntegrationCatalogService } from "./integration-catalog.service.js";
import { IntegrationsService, type IntegrationProvider } from "./integrations.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("integrations")
@Controller("integrations")
export class IntegrationsController {
  constructor(
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(IntegrationCatalogService) private readonly catalog: IntegrationCatalogService,
  ) {}

  /**
   * Fase 3 (doc 14 §2, escopo 2/3/4 — decisões D04/D10/D21) — catálogo de integrações com o
   * estado real de cada uma e os recursos que elas destravam.
   *
   * Leitura para qualquer membro autenticado: o frontend precisa de `unlocked` para decidir se
   * "Mensagens" e "Produtos/Propostas" aparecem no menu e se a rota deixa entrar — esse gate vale
   * para todo usuário, não só para o admin. Nenhum segredo trafega: `values` só carrega campos
   * não sensíveis.
   */
  @Get("catalog")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo extensível de integrações por aba (E-mail/Calendário/Outras) com estado real e recursos destravados (menu Mensagens, Produtos/Propostas)",
  })
  getCatalog(@TenantCtx() tenantContext: TenantContext) {
    return this.catalog.getCatalog(tenantContext);
  }

  @Put("catalog/:key")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Configura uma integração de armazenamento genérico (hoje o gate do Pre-Sales) — só admin; campos secretos vão cifrados e nunca retornam",
  })
  configureGeneric(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("key") key: string,
    @Body() dto: ConfigureIntegrationDto,
  ) {
    return this.catalog.configureGeneric(
      tenantContext,
      viewerEmail,
      key,
      dto.enabled,
      dto.values ?? {},
    );
  }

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
