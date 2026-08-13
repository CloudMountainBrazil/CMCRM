import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readSingleUpload } from "../shared/multipart-upload.js";
import type { TenantContext } from "db";
import { AccountIntelligenceService } from "../account-intelligence/account-intelligence.service.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CompaniesService } from "./companies.service.js";
import { CreateCompanyDto } from "./dto/create-company.dto.js";
import { UpdateCompanyDto } from "./dto/update-company.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest (esbuild/tsx não emite design:paramtypes). */
@ApiTags("companies")
@Controller("companies")
export class CompaniesController {
  constructor(
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(AccountIntelligenceService)
    private readonly accountIntelligence: AccountIntelligenceService,
    // Fase 3: limite de upload por organização exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista empresas reais da organização; ?q= aciona busca full-text real (FTS + pg_trgm), nunca filtro em memória",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("q") q?: string,
    /**
     * Fase 4 do doc 14 (escopo 4) — filtros de enriquecimento resolvidos no BANCO. Os filtros
     * de segmento/responsável que já existiam são de memória, sobre a página carregada; estes
     * varrem a base, que é o que "empresas com situação cadastral irregular" exige para ser uma
     * resposta de risco comercial e não uma amostra.
     */
    @Query("irregular") irregular?: string,
    @Query("businessSize") businessSize?: string,
    @Query("headcountMin") headcountMin?: string,
    @Query("headcountMax") headcountMax?: string,
    @Query("enrichment") enrichment?: string,
  ) {
    const toInt = (value: string | undefined): number | undefined => {
      if (value === undefined || value.trim() === "") return undefined;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
    };
    return this.companies.list(tenantContext, q, {
      irregularOnly: irregular === "true",
      businessSize: businessSize?.trim() || undefined,
      headcountMin: toInt(headcountMin),
      headcountMax: toInt(headcountMax),
      enrichment: enrichment?.trim() || undefined,
    });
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
  @ApiOperation({
    summary:
      "Cria empresa real. Restrito a perfis com permissão de escrita (403 real para Visualizador).",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCompanyDto,
  ) {
    return this.companies.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita empresa real. Restrito a perfis com permissão de escrita. Marcar isStrategic=true dispara enriquecimento automático real de inteligência de conta (doc 12 Fase 16).",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.companies.update(tenantContext, id, dto, viewerEmail);
  }

  @Get(":id/account-intelligence")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Última análise real de inteligência de conta (mapa de influência/SOW/poder de compra, doc 12 §3 Fase 16) — null se nunca rodou para esta empresa.",
  })
  async getAccountIntelligence(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    await this.companies.findById(tenantContext, id);
    return this.accountIntelligence.getLatest(tenantContext, id);
  }

  @Post(":id/account-intelligence/enrich")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dispara sob demanda (botão 'Enriquecer', doc 12 §3 Fase 16) o mesmo fluxo real do gatilho automático: contatos via Econodata + síntese real de IA.",
  })
  async enrichAccountIntelligence(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    const company = await this.companies.findById(tenantContext, id);
    return this.accountIntelligence.enrich(
      tenantContext,
      viewerEmail,
      { id: company.id, taxId: company.taxId, domain: company.domain, name: company.name ?? "" },
      "manual",
    );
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
  @ApiOperation({
    summary:
      "Import real de lista de empresas via CSV (campo multipart 'file'), respeitando o limite de linhas por arquivo",
  })
  async importCsv(@TenantCtx() tenantContext: TenantContext, @Req() request: FastifyRequest) {
    /**
     * Fase 3 (doc 14 §2, escopo 6 / A6): allowlist de tipo (só CSV) e limite de tamanho **por
     * organização** em vez dos 10MB cravados em `main.ts`.
     */
    const file = await readSingleUpload(request, this.db, tenantContext, "planilha");
    const buffer = file.data;
    return this.companies.importCsv(tenantContext, buffer.toString("utf-8"));
  }
}
