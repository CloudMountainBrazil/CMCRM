import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { CustomFieldDefinitionsService } from "./custom-field-definitions.service.js";
import { CreateCustomFieldDefinitionDto } from "./dto/create-custom-field-definition.dto.js";
import { UpdateCustomFieldDefinitionDto } from "./dto/update-custom-field-definition.dto.js";

/**
 * Gestão da DEFINIÇÃO do campo (criar/editar/excluir) é Administração — mesmo guard de
 * `OrganizationsController` (`OrgAdminGuard`). LER a lista de campos é liberado a qualquer
 * usuário autenticado: formulário/filtro de qualquer perfil de negócio precisa saber quais
 * campos personalizados existem para desenhar a tela.
 */
@ApiTags("custom-field-definitions")
@Controller("custom-field-definitions")
export class CustomFieldDefinitionsController {
  constructor(
    @Inject(CustomFieldDefinitionsService)
    private readonly definitions: CustomFieldDefinitionsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista campos personalizados ativos da organização; ?entityType= filtra por entidade",
  })
  list(@TenantCtx() tenantContext: TenantContext, @Query("entityType") entityType?: string) {
    return this.definitions.list(tenantContext, entityType);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Campo personalizado por id" })
  findById(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.definitions.findById(tenantContext, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria campo personalizado. Só o Administrador da Organização." })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateCustomFieldDefinitionDto) {
    return this.definitions.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita campo personalizado (nunca entityType/fieldType). Só o Administrador da Organização.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateCustomFieldDefinitionDto,
  ) {
    return this.definitions.update(tenantContext, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exclui (soft delete) campo personalizado — preserva o valor histórico já gravado. Só o Administrador da Organização.",
  })
  async remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    await this.definitions.remove(tenantContext, id);
    return { ok: true };
  }
}
