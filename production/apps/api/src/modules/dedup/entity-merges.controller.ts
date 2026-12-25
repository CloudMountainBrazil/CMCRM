import { Controller, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { DedupService } from "./dedup.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("dedup")
@Controller("entity-merges")
export class EntityMergesController {
  constructor(@Inject(DedupService) private readonly dedup: DedupService) {}

  @Get()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Mesclagens recentes que ainda podem ser desfeitas" })
  recentes(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.dedup.recentes(tenantContext, viewerEmail);
  }

  @Post(":id/undo")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Desfaz um merge real (empresa ou pessoa): recria o perdedor com o mesmo id e reverte as FKs reatribuídas naquele merge",
  })
  undo(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.dedup.undo(tenantContext, viewerEmail, id);
  }
}
