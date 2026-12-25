import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../../permissions/business-write.guard.js";
import { MatchReadaiMeetingDto } from "./dto/match-readai-meeting.dto.js";
import { ReadAiService } from "./read-ai.service.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * Fase 7 do doc 14 — fila de resolução manual das reuniões do Read.ai que o matching automático
 * (webhook → `processReadAiMeetingActivity`) não conseguiu casar sozinho (domínio ambíguo,
 * empresa sem oportunidade aberta única, etc). Rotas autenticadas normais (`JwtAuthGuard`),
 * diferente do webhook (`ReadAiWebhookController`, público, autenticado por HMAC).
 */
@ApiTags("integrations")
@Controller("integrations/read-ai")
export class ReadAiController {
  constructor(@Inject(ReadAiService) private readonly readAi: ReadAiService) {}

  @Get("unmatched")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista reuniões do Read.ai recebidas sem casamento automático com empresa/oportunidade",
  })
  async listUnmatched(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("limit") limitParam?: string,
    @Query("offset") offsetParam?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitParam) || DEFAULT_LIMIT, 1), MAX_LIMIT);
    const offset = Math.max(Number(offsetParam) || 0, 0);
    return this.readAi.listUnmatched(tenantContext, viewerEmail, { limit, offset });
  }

  @Post(":id/match")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Casa manualmente uma reunião do Read.ai com empresa/oportunidade real; cria/reaproveita a reunião real e dispara o agente Reuniões (mesma regra de dedup do match automático)",
  })
  async match(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: MatchReadaiMeetingDto,
  ) {
    return this.readAi.match(tenantContext, viewerEmail, id, dto);
  }

  @Post(":id/discard")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Marca uma reunião do Read.ai como não pertencente ao CRM (ex. 1:1 interna)",
  })
  async discard(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.readAi.discard(tenantContext, viewerEmail, id);
  }
}
