import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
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
      "Lista propostas reais de uma oportunidade (?opportunityId=, 404 se a oportunidade não existir ou estiver fora do escopo do viewer) ou, sem ?opportunityId, a lista GLOBAL da organização já recortada pelo escopo de perfil do viewer",
  })
  listByOpportunity(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde proposta arquivada. */
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.proposals.listByOpportunity(
      tenantContext,
      viewerEmail,
      opportunityId,
      includeArchived === "true",
    );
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

  /**
   * Baixa o PDF real da proposta recebida do Pre-Sales (achado do dono, 23/09/2026: o CMCRM
   * armazenava o documento em `presales_proposal_provenance.document_storage_key` e nunca o
   * entregava — sem endpoint, sem botão possível). Servido PELO CMCRM a partir da própria
   * chave de storage (decisão do dono: não usar `presales.link` para apontar de volta ao
   * Pre-Sales — funciona com o Pre-Sales fora do ar e sem exigir que o vendedor tenha acesso
   * ao outro produto). Mesmo recorte de acesso de `findById` (404 se a oportunidade dona
   * estiver fora do escopo do viewer) e mesmo padrão de resposta de
   * `CommunicationsController.getAttachmentContent` (Content-Type/Content-Disposition do
   * arquivo original + `nosniff`).
   */
  @Get(":id/document")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Baixa o PDF real da proposta recebida do Pre-Sales (404 se a proposta não tem documento ou está fora do escopo do viewer)",
  })
  async downloadDocument(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { fileName, contentType, data } = await this.proposals.downloadDocument(
      tenantContext,
      viewerEmail,
      id,
    );
    reply.header("Content-Type", contentType);
    reply.header("Content-Disposition", `attachment; filename="${encodeURIComponent(fileName)}"`);
    reply.header("X-Content-Type-Options", "nosniff");
    return data;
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

  @Post(":id/discard")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Descarta uma proposta LOCAL em rascunho (itens voltam a rascunho; nada é apagado). 409 se já enviada/decidida/descartada; 400 se veio do Pre-Sales",
  })
  discard(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.proposals.discard(tenantContext, viewerEmail, id);
  }

  @Post(":id/archive")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Arquivar proposta (gestão: Administrador, Gestor, Diretor — Executivo 403). Vale em qualquer estado, inclusive enviada; só marca archived_at (conteúdo, valor da oportunidade e trilha intactos; sem evento ao Pre-Sales). Volta com includeArchived=true.",
  })
  archive(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.proposals.archive(tenantContext, viewerEmail, id);
  }
}
