import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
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
import { AuditEventService } from "../audit/audit-event.service.js";
import { ReportsViewGuard } from "../permissions/reports-view.guard.js";
import { buildCsv } from "../shared/csv-export.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { ConvertLeadDto, LinkOpportunityDto } from "./dto/convert-lead.dto.js";
import { CreateLeadDto } from "./dto/create-lead.dto.js";
import { UpdateLeadDto } from "./dto/update-lead.dto.js";
import { LeadsService } from "./leads.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("leads")
@Controller("leads")
export class LeadsController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista leads reais visíveis ao perfil do usuário" })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde lead arquivado. */
    @Query("includeArchived") includeArchived?: string,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
  ) {
    return this.leads.list(
      tenantContext,
      viewerEmail,
      includeArchived === "true",
      customFieldId?.trim() || undefined,
      customFieldValue?.trim() || undefined,
    );
  }

  /**
   * CRM-L14 — exportação CSV de leads: mesma consulta da lista (recorte por perfil, arquivados e
   * titulares anonimizados fora, teto de 500). A mensagem livre do lead NÃO sai no arquivo.
   * Exige `reports.view` e grava `leads.export` em audit_log antes de entregar.
   */
  @Get("export")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exporta em CSV os leads que o perfil enxerga (mesmos filtros da lista; anonimizados ficam de fora; no máximo 500 linhas).",
  })
  async exportCsv(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Res() reply: FastifyReply,
    @Query("includeArchived") includeArchived?: string,
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
  ) {
    const rows = await this.leads.list(
      tenantContext,
      viewerEmail,
      includeArchived === "true",
      customFieldId?.trim() || undefined,
      customFieldValue?.trim() || undefined,
    );
    await this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      {
        action: "leads.export",
        entityTable: "leads",
        entityId: tenantContext.organizationId,
        detalhes: { rota: "GET /leads/export", linhas: rows.length },
      },
      { obrigatorio: true },
    );
    const csv = buildCsv(
      [
        "Contato",
        "Origem",
        "Canal",
        "Status",
        "Responsável",
        "Pontuação",
        "Convertido em",
        "Criado em",
      ],
      rows.map((r) => [
        r.contactName,
        r.origin,
        r.channelHandle,
        r.status,
        r.ownerName,
        r.score,
        r.convertedCompanyName,
        r.createdAt,
      ]),
    );
    await reply
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      )
      .send(csv);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lead real por id (404 se fora do escopo de visibilidade do perfil)" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.leads.findById(tenantContext, viewerEmail, id);
  }

  @Get(":id/licitacao")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Licitação do lead e os lotes que ele pode converter" })
  bidOfLead(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.leads.bidOfLead(tenantContext, viewerEmail, id);
  }

  @Post(":id/vincular-oportunidade")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Vincula o lead a uma oportunidade que já existe" })
  linkOpportunity(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkOpportunityDto,
  ) {
    return this.leads.linkOpportunity(tenantContext, viewerEmail, id, dto.opportunityId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria lead real (origem manual ou de canal — webhook real de WhatsApp/formulário chega na Fase 5)",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateLeadDto,
  ) {
    return this.leads.create(tenantContext, dto, viewerEmail);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita lead real" })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadDto,
  ) {
    return this.leads.update(tenantContext, viewerEmail, id, dto);
  }

  @Post(":id/convert")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Converte o lead em uma Oportunidade real (doc 05 §10, Roteiro C)" })
  convert(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConvertLeadDto,
  ) {
    return this.leads.convert(tenantContext, viewerEmail, id, dto);
  }

  /**
   * Fase 4, keytask K-E2: explicação em texto da pontuação do lead, sob demanda e cacheada —
   * botão "Por que esta pontuação?" da ficha, DISTINTO do "Analisar com IA"
   * (`POST /ai-agents/agents/:agentKey/run`, outra keytask, laço de ferramentas, não tocado
   * aqui). Mesmo guard do run de agente: quem só visualiza não dispara chamada faturada.
   */
  @Post(":id/score-explanation")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Explicação em texto da pontuação do lead (IA, sob demanda, cacheada em ai_runs — Fase 4 K-E2)",
  })
  getScoreExplanation(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.leads.getScoreExplanation(tenantContext, viewerEmail, id);
  }
}
