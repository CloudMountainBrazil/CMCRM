import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreatePersonDto, SetReportsToDto } from "./dto/create-person.dto.js";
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

  /**
   * Organograma de uma empresa (escopo 7 do doc 14 §2 Fase 4). Devolve as pessoas com o gestor
   * atual **e** a sugestão automática por nível de decisão para quem ainda não tem vínculo — a
   * sugestão nunca é gravada, é o usuário quem confirma (D12/D16).
   */
  @Get("hierarchy/:companyId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Organograma real da empresa: quem reporta a quem, mais sugestão automática por nível de decisão (não gravada — o usuário confirma).",
  })
  hierarchy(@TenantCtx() tenantContext: TenantContext, @Param("companyId") companyId: string) {
    return this.people.getCompanyHierarchy(tenantContext, companyId);
  }

  /**
   * Único caminho de escrita de `reports_to_person_id`. Endpoint dedicado, e não um campo no
   * `PATCH /people/:id`, porque as duas guardas obrigatórias (ciclo e pessoa de outra
   * organização) vivem no serviço — um segundo caminho de escrita as contornaria.
   */
  @Put(":id/reports-to")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Define a quem a pessoa reporta (`managerId: null` remove). Recusa ciclo e pessoa de outra organização.",
  })
  setReportsTo(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: SetReportsToDto,
  ) {
    return this.people.setReportsTo(tenantContext, id, dto.managerId ?? null);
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
