import {
  Body,
  Controller,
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
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreatePersonDto } from "./dto/create-person.dto.js";
import { LinkCompanyDto } from "./dto/link-company.dto.js";
import { UpdatePersonDto } from "./dto/update-person.dto.js";
import { PeopleService } from "./people.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest (esbuild/tsx não emite design:paramtypes). */
@ApiTags("people")
@Controller("people")
export class PeopleController {
  constructor(@Inject(PeopleService) private readonly people: PeopleService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista pessoas reais da organização; ?q= aciona busca full-text real; ?companyId= filtra vínculos com uma empresa",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("q") q?: string,
    @Query("companyId") companyId?: string,
  ) {
    return this.people.list(tenantContext, q, companyId);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Pessoa real por id, com empresas vinculadas" })
  findById(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.people.findById(tenantContext, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria pessoa real, opcionalmente já vinculada a uma empresa (companyId). Restrito a perfis com permissão de escrita.",
  })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreatePersonDto) {
    return this.people.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita pessoa real. Restrito a perfis com permissão de escrita." })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdatePersonDto,
  ) {
    return this.people.update(tenantContext, id, dto);
  }

  @Post(":id/companies")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Vincula (ou atualiza o vínculo com) uma empresa real. Restrito a perfis com permissão de escrita.",
  })
  linkCompany(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: LinkCompanyDto,
  ) {
    return this.people.linkCompany(tenantContext, id, dto);
  }
}
