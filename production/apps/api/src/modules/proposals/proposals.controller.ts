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
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateProposalDto } from "./dto/create-proposal.dto.js";
import { UpdateProposalDto } from "./dto/update-proposal.dto.js";
import { ProposalsService } from "./proposals.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("proposals")
@Controller("proposals")
export class ProposalsController {
  constructor(@Inject(ProposalsService) private readonly proposals: ProposalsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista propostas reais de uma oportunidade (?opportunityId= obrigatório, 400 se ausente; 404 se a oportunidade não existir ou estiver fora do escopo do viewer)",
  })
  listByOpportunity(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.proposals.listByOpportunity(tenantContext, viewerEmail, opportunityId);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Proposta real por id, com itens reais do catálogo" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.proposals.findById(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria proposta real vinculada a uma oportunidade, com itens do catálogo e valor total calculado",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateProposalDto,
  ) {
    return this.proposals.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Edita status/condições reais de uma proposta (itens são imutáveis após a criação)",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateProposalDto,
  ) {
    return this.proposals.update(tenantContext, viewerEmail, id, dto);
  }
}
