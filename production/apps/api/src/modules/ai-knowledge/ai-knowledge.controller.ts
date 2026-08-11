import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AiKnowledgeService } from "./ai-knowledge.service.js";
import { CreateKnowledgeEntryDto } from "./dto/create-knowledge-entry.dto.js";
import { UpdateKnowledgeEntryDto } from "./dto/update-knowledge-entry.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-knowledge")
@Controller("ai-knowledge")
export class AiKnowledgeController {
  constructor(@Inject(AiKnowledgeService) private readonly knowledge: AiKnowledgeService) {}

  @Get()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Base de conhecimento corporativo real (doc 10 §3, '/app/admin/ai/knowledge') — curadoria restrita ao Administrador da Organização",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.knowledge.list(tenantContext, includeArchived === "true");
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria entrada real de conhecimento corporativo curado" })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateKnowledgeEntryDto,
  ) {
    return this.knowledge.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita/arquiva entrada real de conhecimento (doc 01 §8.7: 'possibilidade de corrigir/arquivar')",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateKnowledgeEntryDto,
  ) {
    return this.knowledge.update(tenantContext, id, dto);
  }
}
