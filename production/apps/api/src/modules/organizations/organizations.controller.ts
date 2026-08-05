import { Body, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BootstrapOrganizationDto } from "./dto/bootstrap-organization.dto.js";
import { OrganizationsService } from "./organizations.service.js";

/** doc 10 §6 item 1 (achado da Fase 0): esbuild/tsx não emite design:paramtypes — todo construtor Nest precisa de @Inject() explícito, nunca inferência implícita por tipo. */
@ApiTags("organizations")
@Controller("organizations")
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  @Get("bootstrap-status")
  @ApiOperation({ summary: "Sem guard — usado pelo frontend para decidir entre /setup (instalação nova) e /login (instalação existente)" })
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
      "Sem guard (não há sessão possível antes do primeiro tenant existir) — cria organização + administrador + equipes reais no Keycloak e no Postgres. Instalação single-shot (doc 10 §6); gating de auto-signup multi-tenant é escopo da Fase 12 (Billing & Platform Operations, CMSaaS).",
  })
  bootstrap(@Body() dto: BootstrapOrganizationDto) {
    return this.organizations.bootstrap(dto);
  }
}
