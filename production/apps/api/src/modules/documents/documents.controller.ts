import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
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
import { readUploads } from "../shared/multipart-upload.js";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { DocumentsService } from "./documents.service.js";
import { UpdateDocumentDto } from "./dto/update-document.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("documents")
@Controller("documents")
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    // Fase 3: o limite de upload e a allowlist são resolvidos por organização, o que exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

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
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde documento arquivado. */
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.documents.list(tenantContext, viewerEmail, {
      companyId,
      opportunityId,
      includeArchived: includeArchived === "true",
    });
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Arquiva/desarquiva documento real (D-ARQUIVAR) — desarquivar é restrito ao Administrador da Organização",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateDocumentDto,
  ) {
    return this.documents.update(tenantContext, viewerEmail, id, dto);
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

  @Post(":id/reprocess")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Tenta ler de novo um documento cujo processamento falhou" })
  async reprocess(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.documents.reprocess(tenantContext, viewerEmail, id);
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
    /**
     * Fase 3 (doc 14 §2, escopo 6): passou a aceitar **lote** e a aplicar **allowlist**. Antes era
     * `await request.file()` — o primeiro arquivo, resto do corpo descartado — e **qualquer tipo de
     * arquivo** era aceito (achado explícito do §2). O limite de tamanho agora é o da organização
     * (A6), não os 10MB cravados em `main.ts`.
     */
    const uploads = await readUploads(request, this.db, tenantContext, { profile: "documento" });
    const created = [];
    for (const upload of uploads) {
      created.push(
        await this.documents.upload(tenantContext, viewerEmail, {
          fileName: upload.fileName,
          declaredMimeType: upload.declaredMimeType,
          data: upload.data,
          companyId,
          opportunityId,
        }),
      );
    }
    // Um arquivo devolve o objeto (contrato antigo, o frontend existente não muda); vários
    // devolvem a lista.
    return created.length === 1 ? created[0] : created;
  }
}
