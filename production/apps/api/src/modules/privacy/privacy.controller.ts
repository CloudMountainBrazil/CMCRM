import { Body, Controller, Get, Inject, Param, Patch, Post, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { DataExportService } from "./data-export.service.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { AnonymizeContactDto } from "./dto/anonymize-contact.dto.js";
import { CreateDataSubjectRequestDto } from "./dto/create-data-subject-request.dto.js";
import { RejectDataSubjectRequestDto } from "./dto/reject-data-subject-request.dto.js";
import { UpsertRetentionPolicyDto } from "./dto/upsert-retention-policy.dto.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";
import { PrivacyService } from "./privacy.service.js";

/**
 * Fase 1 do doc 14 (LGPD e exportação). TODO endpoint aqui é `OrgAdminGuard`: expurgo,
 * anonimização e exportação do tenant inteiro são ações do administrador da organização — não
 * há recorte por capacidade porque não existe caso de uso real de delegar "apagar dado de
 * cliente" a um perfil de negócio.
 */
@ApiTags("privacy")
@Controller("privacy")
export class PrivacyController {
  constructor(
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
    @Inject(DataExportService) private readonly dataExport: DataExportService,
    @Inject(PrivacyTemporalClientService)
    private readonly temporal: PrivacyTemporalClientService,
    // Fase 3 (A10): cota de rota pesada, consumida por usuário depois da autenticação.
    @Inject(HeavyQuotaService) private readonly heavyQuota: HeavyQuotaService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  @Get("retention-policies")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo de tipos de dado com a política de retenção da organização (ou o padrão sugerido, quando ainda não configurada).",
  })
  listRetentionPolicies(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listRetentionPolicies(tenantContext);
  }

  @Patch("retention-policies/:dataType")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Define prazo e liga/desliga a retenção de um tipo de dado." })
  upsertRetentionPolicy(
    @TenantCtx() tenantContext: TenantContext,
    @Param("dataType") dataType: string,
    @Body() dto: UpsertRetentionPolicyDto,
  ) {
    return this.privacy.upsertRetentionPolicy(tenantContext, dataType, dto);
  }

  @Post("retention/run")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa a varredura de expurgo agora, só nesta organização (o agendamento diário roda o mesmo workflow). Irreversível.",
  })
  runRetentionSweep(@TenantCtx() tenantContext: TenantContext) {
    // `actorUserId` propagado de propósito: expurgo é irreversível e a trilha precisa dizer
    // QUEM disparou, não só que aconteceu (achado da revisão de segurança desta fase).
    return this.temporal.runRetentionSweep(tenantContext.organizationId, tenantContext.actorUserId);
  }

  @Get("data-subject-requests")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Pedidos de titular registrados (art. 18 da LGPD)." })
  listRequests(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listDataSubjectRequests(tenantContext);
  }

  @Post("data-subject-requests")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Registra um pedido de titular. Não executa nada ainda." })
  createRequest(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: CreateDataSubjectRequestDto,
  ) {
    return this.privacy.createDataSubjectRequest(tenantContext, dto);
  }

  @Post("data-subject-requests/:id/execute")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa um pedido de esquecimento: anonimiza o titular e apaga as comunicações dele. Irreversível.",
  })
  executeRequest(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.privacy.executeForgetRequest(tenantContext, id);
  }

  @Post("data-subject-requests/:id/reject")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Recusa um pedido de titular, registrando o motivo." })
  rejectRequest(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: RejectDataSubjectRequestDto,
  ) {
    return this.privacy.rejectDataSubjectRequest(tenantContext, id, dto?.notes);
  }

  @Post("anonymize")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Anonimiza um contato diretamente (registra o pedido correspondente já concluído). Irreversível.",
  })
  anonymize(@TenantCtx() tenantContext: TenantContext, @Body() dto: AnonymizeContactDto) {
    return this.privacy.anonymizeContact(tenantContext, dto.subjectType, dto.subjectId);
  }

  /**
   * Fase 3 do doc 14 (escopo 5 / A10): rota PESADA. O §4.3 item 7 descreve o motivo — esta
   * exportação é síncrona, lê o tenant inteiro numa transação e serializa duas vezes (checksum +
   * resposta), então alguns pedidos simultâneos derrubam o processo por memória. Até ela virar job
   * assíncrono no Temporal, a cota apertada é a contenção real.
   *
   * A cota é consumida DENTRO do handler, não por guard: a revisão de segurança desta fase mediu que
   * um guard global roda antes do `JwtAuthGuard`, então um cliente sem token consumia a cota e negava
   * esta rota para os admins do mesmo IP. Aqui já existe usuário autenticado, e a cota é por pessoa.
   */
  @Get("export")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exporta todos os dados da organização em um arquivo JSON com manifesto e checksum SHA-256 verificável.",
  })
  async exportTenant(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Res() reply: FastifyReply,
  ) {
    // Antes de gastar memória: a cota é por usuário, e estoura com 429 + `retryAfterSeconds`.
    await this.heavyQuota.consume(viewerEmail, "tenant-export");
    // AUD5: é a rota de maior vazamento possível (o tenant inteiro) e era só leitura, sem rastro.
    // Grava ANTES de entregar e é obrigatória: se o registro falhar, o arquivo não sai.
    await this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      {
        action: "privacy.export",
        entityTable: "organizations",
        entityId: tenantContext.organizationId,
        detalhes: { rota: "GET /privacy/export" },
      },
      { obrigatorio: true },
    );
    const file = await this.dataExport.exportTenant(tenantContext);
    const filename = `cmcrm-export-${tenantContext.organizationId}-${file.manifest.generatedAt.slice(0, 10)}.json`;
    // `Content-Disposition: attachment` para o navegador salvar em vez de renderizar um JSON
    // de dezenas de MB na aba.
    await reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="${filename}"`)
      .send(JSON.stringify(file));
  }
}
