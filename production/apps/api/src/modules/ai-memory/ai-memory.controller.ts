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
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AiMemoryService } from "./ai-memory.service.js";
import { CreateMemoryEntryDto } from "./dto/create-memory-entry.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-memory")
@Controller("ai-memory")
export class AiMemoryController {
  constructor(@Inject(AiMemoryService) private readonly memory: AiMemoryService) {}

  @Get()
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Memória real versionada (doc 01 §8.7), consumida por '/app/admin/privacy' (governança do que os agentes sabem)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("scopeType") scopeType?: string,
    @Query("scopeId") scopeId?: string,
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.memory.list(tenantContext, {
      scopeType,
      scopeId,
      includeArchived: includeArchived === "true",
    });
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Entrada real de memória curada manualmente por um Administrador (doc 01 §8.7: 'conhecimento corporativo exige curadoria')",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateMemoryEntryDto,
  ) {
    return this.memory.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id/archive")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Arquiva memória real (doc 01 §8.7: 'possibilidade de corrigir/arquivar')",
  })
  archive(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.memory.archive(tenantContext, id);
  }
}
