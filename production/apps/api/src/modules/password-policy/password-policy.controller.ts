import { Body, Controller, Get, Inject, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { UpdatePasswordPolicyDto } from "./dto/update-password-policy.dto.js";
import { PasswordPolicyService } from "./password-policy.service.js";

/**
 * F3 do doc 17 (01/09/2026) — a política de senha da organização, em Administração › Usuários.
 *
 * `OrgAdminGuard` nas duas rotas, sem recorte por capacidade: dizer como as senhas desta
 * organização devem ser é a mesma alçada de convidar e desligar gente, que já é do org_admin.
 *
 * Não há rota pública equivalente à do PreSales/CMSaaS porque neste produto não existe (ainda)
 * formulário de senha para avisar: quem troca senha aqui é o Keycloak, até a F4.
 */
@ApiTags("password-policy")
@Controller("password-policy")
export class PasswordPolicyController {
  constructor(@Inject(PasswordPolicyService) private readonly politica: PasswordPolicyService) {}

  @Get()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Política de senha da organização (ou o padrão de fábrica, quando ainda não configurada), com os limites aceitos.",
  })
  ler(@TenantCtx() tenantContext: TenantContext) {
    return this.politica.lerPoliticaParaTela(tenantContext);
  }

  @Put()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Grava a política de senha da organização. Valores fora dos limites são grampeados, não recusados — a resposta traz o que passou a valer.",
  })
  gravar(@TenantCtx() tenantContext: TenantContext, @Body() dto: UpdatePasswordPolicyDto) {
    return this.politica.gravarPolitica(tenantContext, dto);
  }
}
