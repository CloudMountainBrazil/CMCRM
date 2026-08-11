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
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateEconomicGroupDto } from "./dto/create-economic-group.dto.js";
import { LinkCompanyDto } from "./dto/link-company.dto.js";
import { LinkKeyPersonDto } from "./dto/link-key-person.dto.js";
import { UpdateEconomicGroupDto } from "./dto/update-economic-group.dto.js";
import { EconomicGroupsService } from "./economic-groups.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("economic-groups")
@Controller("economic-groups")
export class EconomicGroupsController {
  constructor(
    @Inject(EconomicGroupsService) private readonly economicGroups: EconomicGroupsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista grupos econômicos reais da organização; ?q= aciona busca full-text real",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("q") q?: string,
  ) {
    return this.economicGroups.list(tenantContext, viewerEmail, q);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Grupo econômico real por id, com empresas/pessoas-chave/oportunidades/atividades/documentos reais e painel agregado de inteligência de conta",
  })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.economicGroups.findById(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Cria grupo econômico real. Restrito a perfis com permissão de escrita.",
  })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateEconomicGroupDto) {
    return this.economicGroups.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Edita grupo econômico real. Restrito a perfis com permissão de escrita.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateEconomicGroupDto,
  ) {
    return this.economicGroups.update(tenantContext, id, dto);
  }

  @Post(":id/companies")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Vincula uma empresa real ao grupo (escreve companies.economic_group_id via CompaniesService)",
  })
  linkCompany(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: LinkCompanyDto,
  ) {
    return this.economicGroups.linkCompany(tenantContext, id, dto.companyId);
  }

  @Delete(":id/companies/:companyId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove uma empresa do grupo (não apaga a empresa)" })
  unlinkCompany(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Param("companyId") companyId: string,
  ) {
    return this.economicGroups.unlinkCompany(tenantContext, id, companyId);
  }

  @Post(":id/key-people")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Marca uma pessoa real como estratégica para o grupo (doc 01 §7.4)" })
  addKeyPerson(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: LinkKeyPersonDto,
  ) {
    return this.economicGroups.addKeyPerson(tenantContext, id, dto);
  }

  @Delete(":id/key-people/:personId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove uma pessoa da lista de estratégicas do grupo" })
  removeKeyPerson(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Param("personId") personId: string,
  ) {
    return this.economicGroups.removeKeyPerson(tenantContext, id, personId);
  }
}
