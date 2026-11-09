import { Body, Controller, Get, Inject, Param, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CustomFieldValuesService } from "./custom-field-values.service.js";
import { SetCustomFieldValueDto } from "./dto/set-custom-field-value.dto.js";

/**
 * Valor de campo personalizado POR REGISTRO — mesmo guard de escrita de empresa/pessoa/lead/
 * oportunidade (`business.write`), nunca `OrgAdminGuard` (preencher campo não é
 * administração). `@ViewerEmail()` (U-CRMB-22-VISIBILIDADE, 09/11/2026): o serviço precisa
 * de quem está perguntando para reusar o recorte de visibilidade de `opportunity`/`lead`
 * (`OpportunitiesService.findById`/`LeadsService.findById`) — sem isto, o serviço não tem
 * como saber se o viewer deveria ver aquela oportunidade/lead específica.
 */
@ApiTags("custom-field-values")
@Controller("custom-field-values/:entityType/:entityId")
export class CustomFieldValuesController {
  constructor(
    @Inject(CustomFieldValuesService) private readonly values: CustomFieldValuesService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Todos os valores de campo personalizado de um registro (empresa/pessoa/lead/oportunidade)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
  ) {
    return this.values.listForEntity(tenantContext, viewerEmail, entityType, entityId);
  }

  @Put(":fieldDefinitionId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Grava (ou limpa, com value=null) o valor de um campo personalizado para o registro",
  })
  async setValue(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
    @Param("fieldDefinitionId") fieldDefinitionId: string,
    @Body() dto: SetCustomFieldValueDto,
  ) {
    await this.values.setValue(
      tenantContext,
      viewerEmail,
      entityType,
      entityId,
      fieldDefinitionId,
      dto.value,
    );
    return { ok: true };
  }
}
