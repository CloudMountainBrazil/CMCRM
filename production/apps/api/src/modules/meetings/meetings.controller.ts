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
import { readSingleUpload, readUploads } from "../shared/multipart-upload.js";
import { ConfirmMeetingActionsDto, SaveMeetingRecordDto } from "./dto/meeting-record.dto.js";
import { MeetingRecordService } from "./meeting-record.service.js";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateMeetingDto } from "./dto/create-meeting.dto.js";
import { UpdateMeetingDto } from "./dto/update-meeting.dto.js";
import { MeetingsService } from "./meetings.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("meetings")
@Controller("meetings")
export class MeetingsController {
  constructor(
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(MeetingRecordService) private readonly record: MeetingRecordService,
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
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde reunião arquivada. */
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.meetings.list(tenantContext, viewerEmail, {
      companyId,
      opportunityId,
      includeArchived: includeArchived === "true",
    });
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

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita assunto, data/hora e participantes, ou arquiva/desarquiva (desarquivar: só Administrador). 409 em conflito de edição",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateMeetingDto,
  ) {
    return this.meetings.update(tenantContext, viewerEmail, id, dto);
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

  @Get(":id/record")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Situação, resultado, texto, arquivos, sugestões e tarefas da reunião" })
  getRecord(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.record.get(tenantContext, viewerEmail, id);
  }

  @Patch(":id/record")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Salva situação, resultado e texto, sem IA" })
  saveRecord(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SaveMeetingRecordDto,
  ) {
    return this.record.save(tenantContext, viewerEmail, id, dto);
  }

  @Get(":id/files/:documentId/download-url")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "URL assinada de um arquivo da reunião" })
  fileUrl(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Param("documentId") documentId: string,
  ) {
    return this.record.downloadUrl(tenantContext, viewerEmail, id, documentId);
  }

  @Post(":id/actions/analyze")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Sugere ações pela IA do CMSaaS; não cria tarefa" })
  analyze(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.record.analyze(tenantContext, viewerEmail, id);
  }

  @Post(":id/actions/confirm")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria as tarefas escolhidas; repetir não duplica" })
  confirm(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: ConfirmMeetingActionsDto,
  ) {
    return this.record.confirm(tenantContext, viewerEmail, id, dto);
  }

  @Post(":id/files")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Anexa ata ou arquivo (multipart 'file'): antivírus e leitor local, sem IA",
  })
  async attach(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Req() request: FastifyRequest,
  ) {
    const files = await readUploads(request, this.db, tenantContext, { profile: "documento" });
    return this.record.attach(tenantContext, viewerEmail, id, files);
  }
}
