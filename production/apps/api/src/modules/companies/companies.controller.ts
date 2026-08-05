import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CompaniesService } from "./companies.service.js";
import { CreateCompanyDto } from "./dto/create-company.dto.js";
import { UpdateCompanyDto } from "./dto/update-company.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest (esbuild/tsx não emite design:paramtypes). */
@ApiTags("companies")
@Controller("companies")
export class CompaniesController {
  constructor(@Inject(CompaniesService) private readonly companies: CompaniesService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista empresas reais da organização; ?q= aciona busca full-text real (FTS + pg_trgm), nunca filtro em memória" })
  list(@TenantCtx() tenantContext: TenantContext, @Query("q") q?: string) {
    return this.companies.list(tenantContext, q);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Empresa real por id" })
  findById(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.companies.findById(tenantContext, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria empresa real. Restrito a perfis com permissão de escrita (403 real para Visualizador)." })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateCompanyDto) {
    return this.companies.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita empresa real. Restrito a perfis com permissão de escrita." })
  update(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string, @Body() dto: UpdateCompanyDto) {
    return this.companies.update(tenantContext, id, dto);
  }

  /**
   * Import real de CSV via `@fastify/multipart` (registrado em `main.ts`) — lido do stream
   * multipart direto, sem `@nestjs/platform-express`/Multer (não faz parte da stack Fastify
   * desta API, doc 06 §21.2). Sem DTO de corpo (multipart, não JSON) — por isso não passa
   * pelo `ValidationPipe` global; validação de linhas acontece em `CompaniesService.importCsv`.
   */
  @Post("import")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Import real de lista de empresas via CSV (campo multipart 'file'), respeitando o limite de linhas por arquivo" })
  async importCsv(@TenantCtx() tenantContext: TenantContext, @Req() request: FastifyRequest) {
    const file = await request.file();
    if (!file) throw new BadRequestException("nenhum arquivo enviado (campo multipart 'file')");
    const buffer = await file.toBuffer();
    return this.companies.importCsv(tenantContext, buffer.toString("utf-8"));
  }
}
