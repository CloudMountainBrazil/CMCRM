import { Controller, Get, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { AiActionsService } from "./ai-actions.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-actions")
@Controller("ai-actions")
export class AiActionsController {
  constructor(@Inject(AiActionsService) private readonly aiActions: AiActionsService) {}

  @Get("undoable")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Ações de IA ainda não desfeitas (mais recentes primeiro). Sem filtro: lista geral ('Ações da IA recentes'). Com entityTable+entityId: para mostrar 'Desfazer' numa tela específica",
  })
  listUndoable(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("entityTable") entityTable?: string,
    @Query("entityId") entityId?: string,
  ) {
    return this.aiActions.listUndoable(tenantContext, viewerEmail, { entityTable, entityId });
  }

  @Post(":id/undo")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Desfaz uma ação real de IA (idempotente — 409 se já desfeita, ou se um humano alterou o registro depois)",
  })
  undo(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.aiActions.undo(tenantContext, viewerEmail, id, tenantContext.actorUserId ?? null);
  }
}
