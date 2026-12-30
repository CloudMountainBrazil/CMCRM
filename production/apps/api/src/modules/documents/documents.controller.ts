import {
  BadRequestException,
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
  Res,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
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
import {
  ConfirmDraftDto,
  OpportunityDraftsService,
  SaveReviewDto,
} from "./opportunity-drafts.service.js";
import { UpdateDocumentDto } from "./dto/update-document.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("documents")
@Controller("documents")
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    // Fase 3: o limite de upload e a allowlist são resolvidos por organização, o que exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunityDraftsService) private readonly drafts: OpportunityDraftsService,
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
    @Query("leadId") leadId?: string,
  ) {
    return this.documents.list(tenantContext, viewerEmail, {
      companyId,
      opportunityId,
      leadId,
      includeArchived: includeArchived === "true",
    });
  }

  @Get("opportunity-drafts")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Rascunhos de oportunidade por arquivo do usuário atual" })
  listDrafts(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("id", new ParseUUIDPipe({ optional: true })) id?: string,
  ) {
    return this.drafts.list(tenantContext, viewerEmail, id);
  }

  @Post("opportunity-drafts")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Inicia um rascunho privado de oportunidade a partir de um arquivo" })
  async startDraft(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Req() request: FastifyRequest,
  ) {
    const [file] = await readUploads(request, this.db, tenantContext, {
      profile: "documento",
      maxFiles: 1,
    });
    if (!file) throw new BadRequestException("Envie um arquivo para análise.");
    return this.documents.upload(tenantContext, viewerEmail, {
      draft: true,
      fileName: file.fileName,
      declaredMimeType: file.declaredMimeType,
      data: file.data,
    });
  }

  @Post("opportunity-drafts/:id/review")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Grava a revisão do rascunho, sem criar a oportunidade" })
  review(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveReviewDto,
  ) {
    return this.drafts.review(tenantContext, viewerEmail, id, dto);
  }

  @Post("opportunity-drafts/:id/confirm")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria a oportunidade revisada e vincula o arquivo, num só commit" })
  confirm(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmDraftDto,
  ) {
    return this.drafts.confirm(tenantContext, viewerEmail, id, dto);
  }

  @Get(":id/content")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Baixa o arquivo após validar acesso, antivírus e SHA-256" })
  async content(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const file = await this.documents.download(tenantContext, viewerEmail, id);
    const name = encodeURIComponent(file.fileName.replace(/[\\/]/g, "_")).replaceAll("'", "%27");
    reply.header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.data, {
      type: "application/octet-stream",
      disposition: `attachment; filename="${name}"; filename*=UTF-8''${name}`,
      length: file.data.length,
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
    @Query("leadId") leadId?: string,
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
          leadId,
        }),
      );
    }
    // Um arquivo devolve o objeto (contrato antigo, o frontend existente não muda); vários
    // devolvem a lista.
    return created.length === 1 ? created[0] : created;
  }
}
