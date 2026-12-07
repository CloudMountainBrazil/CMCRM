import { Body, Controller, Get, Inject, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { BootstrapOrganizationDto } from "./dto/bootstrap-organization.dto.js";
import { UpdateApprovalSettingsDto } from "./dto/update-approval-settings.dto.js";
import { UpdateEmailSignatureTemplateDto } from "./dto/update-email-signature-template.dto.js";
import { UpdateOrganizationNameDto } from "./dto/update-organization-name.dto.js";
import { UpdateOperationalSettingsDto } from "./dto/update-operational-settings.dto.js";
import { OrganizationsService } from "./organizations.service.js";

/** doc 10 §6 item 1 (achado da Fase 0): esbuild/tsx não emite design:paramtypes — todo construtor Nest precisa de @Inject() explícito, nunca inferência implícita por tipo. */
@ApiTags("organizations")
@Controller("organizations")
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  @Get("bootstrap-status")
  @ApiOperation({
    summary:
      "Sem guard — usado pelo frontend para decidir entre /setup (instalação nova) e /login (instalação existente)",
  })
  async bootstrapStatus() {
    return { hasAnyOrganization: await this.organizations.hasAnyOrganization() };
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Organização real do tenant autenticado" })
  findMine(@TenantCtx() tenantContext: TenantContext) {
    return this.organizations.findMine(tenantContext);
  }

  @Post("bootstrap")
  @ApiOperation({
    summary:
      "Sem guard de sessão (não há sessão possível antes do primeiro tenant existir) — cria organização + administrador + equipes reais no Keycloak e no Postgres. Instalação single-shot, agora reforçado no próprio serviço (achado CRÍTICO da revisão de segurança da Fase 14, doc 10 §6): rejeita com 409 se a instalação já tem uma organização, exceto quando ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true (só ambiente de desenvolvimento/e2e).",
  })
  bootstrap(@Body() dto: BootstrapOrganizationDto) {
    return this.organizations.bootstrap(dto);
  }

  /**
   * Fase 3 (doc 14 §2, escopo 5 / A3, A4, A6, A7) — configurações operacionais por organização:
   * SLA, horário comercial, limite de upload, moeda, fuso e idioma. Tudo isto vivia em variável de
   * ambiente ou cravado no código antes desta fase.
   */
  @Patch("me/operational-settings")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Configuracoes operacionais da organizacao: SLA por org (era env var global), horario comercial/dias uteis, limite de upload, moeda, fuso e idioma",
  })
  updateOperationalSettings(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: UpdateOperationalSettingsDto,
  ) {
    return this.organizations.updateOperationalSettings(tenantContext, dto);
  }

  @Patch("me/name")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Renomeia a organizacao (so o nome de exibicao; o slug nao muda). Obrigatorio, sem espacos nas pontas, ate 120 caracteres. A mudanca (nome antigo e novo) fica na trilha de auditoria pelo gatilho de `organizations`. So o Administrador da Organizacao edita.",
  })
  updateName(@TenantCtx() tenantContext: TenantContext, @Body() dto: UpdateOrganizationNameDto) {
    return this.organizations.updateName(tenantContext, dto);
  }

  @Patch("me/approval-settings")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Fase 9 (doc 10 §3): limite real de desconto sem escalonamento — acima disto, envio de proposta exige aprovação real (módulo approvals). Inclui `discountSelfDecisionAllowed` (U-CRMB-14, CMCRM-033): exceção à segregação de quem decide a própria aprovação de desconto. Só o Administrador da Organização edita.",
  })
  updateApprovalSettings(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: UpdateApprovalSettingsDto,
  ) {
    return this.organizations.updateApprovalSettings(tenantContext, dto);
  }

  @Patch("me/email-signature-template")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Modelo de assinatura de e-mail padrão da organização (placeholders {{nome}}/{{cargo}}/{{telefone}}/{{email}}/{{empresa}}, substituídos no frontend ao montar o compose) — sanitizado no servidor antes de persistir. Só o Administrador da Organização edita.",
  })
  updateEmailSignatureTemplate(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: UpdateEmailSignatureTemplateDto,
  ) {
    return this.organizations.updateEmailSignatureTemplate(tenantContext, dto);
  }
}
