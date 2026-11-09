import { Body, Controller, Get, Inject, Param, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CustomFieldValuesService } from "./custom-field-values.service.js";
import { SetCustomFieldValueDto } from "./dto/set-custom-field-value.dto.js";

/** Valor de campo personalizado POR REGISTRO — mesmo guard de escrita de empresa/pessoa/lead/oportunidade (`business.write`), nunca `OrgAdminGuard` (preencher campo não é administração). */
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
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
  ) {
    return this.values.listForEntity(tenantContext, entityType, entityId);
  }

  @Put(":fieldDefinitionId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Grava (ou limpa, com value=null) o valor de um campo personalizado para o registro",
  })
  async setValue(
    @TenantCtx() tenantContext: TenantContext,
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
    @Param("fieldDefinitionId") fieldDefinitionId: string,
    @Body() dto: SetCustomFieldValueDto,
  ) {
    await this.values.setValue(tenantContext, entityType, entityId, fieldDefinitionId, dto.value);
    return { ok: true };
  }
}
