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
import { CreateCompanyWithGroupDto } from "./dto/create-company-with-group.dto.js";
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
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde grupo arquivado. */
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.economicGroups.list(tenantContext, viewerEmail, q, includeArchived === "true");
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
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateEconomicGroupDto,
  ) {
    return this.economicGroups.create(tenantContext, dto, viewerEmail);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Edita grupo econômico real. Restrito a perfis com permissão de escrita.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateEconomicGroupDto,
  ) {
    return this.economicGroups.update(tenantContext, id, dto, viewerEmail);
  }

  /**
   * Fase 4 do doc 19 — cria a empresa E o grupo econômico numa chamada só, quando o dado
   * público prova o vínculo pela holding. Mesmo guard de escrita do `create`: nascer com
   * grupo é criar grupo.
   */
  @Post("from-cnpj")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria a empresa e o grupo econômico com a holding como cabeça, a partir do vínculo provado no quadro de sócios.",
  })
  createCompanyWithHoldingGroup(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCompanyWithGroupDto,
  ) {
    return this.economicGroups.createCompanyWithHoldingGroup(tenantContext, viewerEmail, dto);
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
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: LinkCompanyDto,
  ) {
    return this.economicGroups.linkCompany(tenantContext, id, dto.companyId, viewerEmail);
  }

  @Delete(":id/companies/:companyId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove uma empresa do grupo (não apaga a empresa)" })
  unlinkCompany(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Param("companyId") companyId: string,
  ) {
    return this.economicGroups.unlinkCompany(tenantContext, id, companyId, viewerEmail);
  }

  @Post(":id/key-people")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Marca uma pessoa real como estratégica para o grupo (doc 01 §7.4)" })
  addKeyPerson(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: LinkKeyPersonDto,
  ) {
    return this.economicGroups.addKeyPerson(tenantContext, viewerEmail, id, dto);
  }

  @Delete(":id/key-people/:personId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove uma pessoa da lista de estratégicas do grupo" })
  removeKeyPerson(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Param("personId") personId: string,
  ) {
    return this.economicGroups.removeKeyPerson(tenantContext, viewerEmail, id, personId);
  }
}
