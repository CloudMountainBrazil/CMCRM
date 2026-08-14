import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readSingleUpload } from "../shared/multipart-upload.js";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateMeetingDto } from "./dto/create-meeting.dto.js";
import { MeetingsService } from "./meetings.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("meetings")
@Controller("meetings")
export class MeetingsController {
  constructor(
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    // Fase 3: limite de upload por organização exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista reuniões reais, opcionalmente filtradas por empresa/oportunidade",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId?: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.meetings.list(tenantContext, viewerEmail, { companyId, opportunityId });
  }

  @Get("today")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Agenda de hoje real (Meu Dia) — reuniões agendadas para o dia corrente",
  })
  listToday(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.meetings.listToday(tenantContext, viewerEmail);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reunião real por id (transcrição/briefing reais quando processada), 404 se fora do escopo do perfil",
  })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.meetings.findById(tenantContext, viewerEmail, id);
  }

  @Get(":id/readai-comparison")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Compara a análise do CMCRM (briefing interno) com a do Read.ai para a MESMA reunião — 404 se não houver dupla análise",
  })
  getReadaiComparison(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.meetings.getReadaiComparison(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Registra uma reunião real" })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateMeetingDto,
  ) {
    return this.meetings.create(tenantContext, viewerEmail, dto);
  }

  /**
   * Upload real de gravação (campo multipart 'file') — dispara transcrição + briefing reais
   * via Temporal. Mesma decisão de query string vs. campo multipart de `DocumentsController`.
   */
  @Post(":id/recording")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Upload real de gravação de reunião; dispara transcrição real (OpenAI whisper-1) + briefing real via Temporal",
  })
  async uploadRecording(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Req() request: FastifyRequest,
  ) {
    /**
     * Fase 3 (doc 14 §2, escopo 6 / A6): allowlist de tipo (gravação) e limite de tamanho **por
     * organização** em vez dos 10MB cravados em `main.ts`.
     */
    const file = await readSingleUpload(request, this.db, tenantContext, "gravacao");
    const buffer = file.data;
    return this.meetings.uploadRecording(tenantContext, viewerEmail, id, {
      fileName: file.fileName,
      declaredMimeType: file.declaredMimeType,
      data: buffer,
    });
  }
}
