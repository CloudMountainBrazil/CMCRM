import { Controller, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readSingleUpload } from "../shared/multipart-upload.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { MeetingsService } from "./meetings.service.js";

/**
 * Fase 7 do doc 14 — `POST /opportunities/:id/voice-note`. Mora em `meetings` (não em
 * `opportunities`) de propósito: `MeetingsModule` já importa `OpportunitiesModule` para
 * validar vínculo (`assertOpportunityRef`); o inverso importaria `MeetingsModule` dentro de
 * `OpportunitiesModule`, criando uma dependência circular entre os dois módulos. O prefixo de
 * rota (`opportunities/:id/voice-note`) não precisa bater com o nome do módulo — só com o
 * contrato da API.
 */
@ApiTags("meetings")
@Controller("opportunities")
export class OpportunityVoiceNoteController {
  constructor(
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  @Post(":id/voice-note")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Upload real de nota de voz da oportunidade; reusa o pipeline de reunião (scan ClamAV + transcrição real + briefing real + gatilho do agente Reuniões via Temporal)",
  })
  async uploadVoiceNote(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") opportunityId: string,
    @Req() request: FastifyRequest,
  ) {
    // Mesmo profile de allowlist ('gravacao') e mesmo limite por organização de
    // `POST /meetings/:id/recording` — nunca reimplementa a validação de tipo/tamanho.
    const file = await readSingleUpload(request, this.db, tenantContext, "gravacao");
    return this.meetings.createVoiceNote(tenantContext, viewerEmail, opportunityId, {
      fileName: file.fileName,
      declaredMimeType: file.declaredMimeType,
      data: file.data,
    });
  }
}
