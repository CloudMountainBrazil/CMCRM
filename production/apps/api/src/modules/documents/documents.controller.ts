import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { DocumentsService } from "./documents.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("documents")
@Controller("documents")
export class DocumentsController {
  constructor(@Inject(DocumentsService) private readonly documents: DocumentsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista documentos reais, opcionalmente filtrados por empresa/oportunidade",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId?: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.documents.list(tenantContext, viewerEmail, { companyId, opportunityId });
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Documento real por id (status/extração/embeddings), 404 se fora do escopo do perfil",
  })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.documents.findById(tenantContext, viewerEmail, id);
  }

  @Get(":id/download-url")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "URL assinada real (HMAC + expiração de 5 minutos) para o objeto em storage",
  })
  getDownloadUrl(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.documents.getDownloadUrl(tenantContext, viewerEmail, id);
  }

  /**
   * Upload real via `@fastify/multipart` (registrado em `main.ts`, campo 'file') — mesmo
   * padrão de `CompaniesController.importCsv` (Fase 2). `companyId`/`opportunityId` vêm como
   * query string (não campo multipart) — decisão desta fase para não precisar iterar
   * `request.parts()` misturando arquivo+campos de texto; `apiUpload()` do frontend já aceita
   * um `path` com query string, sem mudança no cliente. Validação de UUID acontece via
   * `CompaniesService.findById`/`OpportunitiesService.findById` (FK cross-módulo, doc 10 §2
   * item 3), não pelo `ValidationPipe` global (multipart não é JSON).
   */
  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Upload real de documento (campo multipart 'file'); dispara storage real + scan ClamAV + extração/chunking/embeddings via Temporal",
  })
  async upload(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Req() request: FastifyRequest,
    @Query("companyId") companyId?: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    const file = await request.file();
    if (!file) throw new BadRequestException("nenhum arquivo enviado (campo multipart 'file')");
    const buffer = await file.toBuffer();
    return this.documents.upload(tenantContext, viewerEmail, {
      fileName: file.filename,
      declaredMimeType: file.mimetype,
      data: buffer,
      companyId,
      opportunityId,
    });
  }
}
