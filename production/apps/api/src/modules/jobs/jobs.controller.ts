import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { JobsService } from "./jobs.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("jobs")
@Controller("jobs")
export class JobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Get("active")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Fase 21 (doc 12 §3) — jobs reais em execução (rodapé): lote com % real + chamadas de IA próprias em execução",
  })
  async active(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    const [batchJobs, aiJobs] = await Promise.all([
      this.jobs.listActiveBatchJobs(),
      this.jobs.listMyActiveAiJobs(tenantContext, viewerEmail),
    ]);
    return { batchJobs, aiJobs };
  }
}
