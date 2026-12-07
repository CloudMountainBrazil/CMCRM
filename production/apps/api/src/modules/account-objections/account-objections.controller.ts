import { Body, Controller, Get, Inject, Param, Patch, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { AccountObjectionsService } from "./account-objections.service.js";
import { UpdateAccountObjectionStatusDto } from "./dto/update-account-objection-status.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("account-objections")
@Controller("account-objections")
export class AccountObjectionsController {
  constructor(
    @Inject(AccountObjectionsService) private readonly accountObjections: AccountObjectionsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Objeções REAIS da conta (account_objections), mais recentes primeiro — distinto do texto solto dentro do JSON de análise de IA (sections.conversation.objections)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId: string,
  ) {
    return this.accountObjections.list(tenantContext, companyId, viewerEmail);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Marca a objeção como resolvida ou descartada (ação humana real)" })
  updateStatus(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateAccountObjectionStatusDto,
  ) {
    return this.accountObjections.updateStatus(tenantContext, id, dto.status, viewerEmail);
  }
}
