import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { ApprovalDeciderGuard } from "./approval-decider.guard.js";
import { ApprovalsService } from "./approvals.service.js";
import { DecideApprovalItemDto } from "./dto/decide-approval-item.dto.js";
import { SubmitProposalDto } from "./dto/submit-proposal.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("approvals")
@Controller("approvals")
export class ApprovalsController {
  constructor(@Inject(ApprovalsService) private readonly approvals: ApprovalsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Fila real de aprovações (doc 10 §3) — escopo herdado de proposals/opportunities, não um recorte próprio",
  })
  list(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.approvals.list(tenantContext, viewerEmail);
  }

  @Get("pending-count")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Quantas aprovações pendentes o viewer enxerga (mesmo recorte da fila), sem itens",
  })
  pendingCount(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.approvals.pendingCount(tenantContext, viewerEmail);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Aprovação real por id, com itens reais" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.approvals.findById(tenantContext, viewerEmail, id);
  }

  @Post("proposal-submissions")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Único caminho real para enviar uma proposta (doc 10 §3): dentro do limite de desconto da organização, aplica na hora; acima, cria a fila de aprovação real e deixa a proposta 'aguardando_aprovacao'.",
  })
  submitProposal(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: SubmitProposalDto,
  ) {
    return this.approvals.submitProposal(tenantContext, viewerEmail, dto.proposalId);
  }

  @Patch(":id/items/:itemId")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard, ApprovalDeciderGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Decisão real por item (aprovação parcial real, doc 10 §3) — restrita a Gestor Comercial/Administrador (escalonamento). Efeito imediato real na proposta/oportunidade associada.",
  })
  decideItem(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Param("itemId") itemId: string,
    @Body() dto: DecideApprovalItemDto,
  ) {
    return this.approvals.decideItem(tenantContext, viewerEmail, id, itemId, dto);
  }
}
