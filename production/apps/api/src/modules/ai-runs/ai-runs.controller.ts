import { Controller, Get, Inject, Param, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { AiRunsService } from "./ai-runs.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-runs")
@Controller("ai-runs")
export class AiRunsController {
  constructor(@Inject(AiRunsService) private readonly aiRuns: AiRunsService) {}

  @Get()
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Trace real das execuções de agente (doc 10 §3, '/app/admin/ai/runs') — restrito a Gestor Comercial/Administrador",
  })
  async list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("agentKey") agentKey?: string,
    @Query("targetType") targetType?: string,
    @Query("targetId") targetId?: string,
  ) {
    const runs = await this.aiRuns.list(tenantContext, { agentKey, targetType, targetId });
    return this.aiRuns.withoutHiddenAccountAi(tenantContext, viewerEmail, runs);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Trace real de uma execução específica" })
  async findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    const run = await this.aiRuns.findById(tenantContext, id);
    const [visible] = await this.aiRuns.withoutHiddenAccountAi(tenantContext, viewerEmail, [run]);
    return visible;
  }
}
